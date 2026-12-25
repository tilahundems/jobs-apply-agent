import type { ProfileInput, TelegramChatInput } from "@et/contracts"
import {
  type CandidateProfile,
  candidateProfile,
  db,
  requiredOrganizationId,
  tenantWhere,
  user,
} from "@et/db"
import { Inject, Injectable } from "@nestjs/common"
import { and, eq } from "drizzle-orm"
import { type AuditRecorder, InjectAudit } from "../common/audit.port.js"
import { JobsService } from "./jobs.service.js"

@Injectable()
export class ProfileService {
  constructor(
    @Inject(JobsService) private readonly jobs: JobsService,
    @InjectAudit() private readonly audit?: AuditRecorder
  ) {}

  async current(): Promise<CandidateProfile | null> {
    return (
      (await db.query.candidateProfile.findFirst({
        where: tenantWhere(candidateProfile.organizationId),
      })) ?? null
    )
  }

  async get() {
    return { profile: await this.current() }
  }

  /**
   * The chat the bot already messages this account on. Without it a chat is
   * unknown to the bots, so one account's postings never reach another's
   * phone.
   */
  async getTelegramChat(userId: string) {
    const [row] = await db
      .select({ chatId: user.telegramChatId })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1)
    return { chatId: row?.chatId ?? "" }
  }

  /** Links a chat to this account; an empty id unlinks it. */
  async saveTelegramChat(userId: string, input: TelegramChatInput) {
    const chatId = input.chatId.trim()
    await db
      .update(user)
      .set({ telegramChatId: chatId || null })
      .where(eq(user.id, userId))

    await this.audit?.record({
      actorId: userId,
      actorType: "USER",
      action: "PROFILE_TELEGRAM_UPDATED",
      resourceType: "user",
      resourceId: userId,
      newValues: { chatId },
    })

    return { chatId }
  }

  /** One profile per organization: update it if it exists, otherwise create it. */
  async save(userId: string, input: ProfileInput) {
    const existing = await this.current()
    const id = existing?.id ?? crypto.randomUUID()

    if (existing) {
      await db
        .update(candidateProfile)
        .set({ ...input })
        .where(
          and(
            eq(candidateProfile.id, existing.id),
            tenantWhere(candidateProfile.organizationId)
          )
        )
    } else {
      await db.insert(candidateProfile).values({
        id,
        ...input,
        organizationId: requiredOrganizationId(),
      })
    }

    // Removing a channel from the list stops the agent reading it, so its
    // postings leave the matches list instead of lingering there.
    if (existing) {
      await this.jobs.dropUnwatched(
        input.sources.channels,
        Boolean(input.sources.linkedIn?.keywords.trim())
      )
      // Raising the minimum match score removes the postings that only cleared
      // the old, lower value.
      await this.jobs.dropBelowThreshold(input.preferences.minMatchScore)
    }

    await this.audit?.record({
      actorId: userId,
      actorType: "USER",
      action: existing ? "PROFILE_UPDATED" : "PROFILE_CREATED",
      resourceType: "candidate_profile",
      resourceId: id,
      newValues: {
        name: input.name,
        channels: input.sources.channels,
        minMatchScore: input.preferences.minMatchScore,
      },
    })

    return this.get()
  }
}

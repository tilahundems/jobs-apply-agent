import { UsePermision } from "@et/authz"
import {
  type ProfileInput,
  profileInputSchema,
  type TelegramChatInput,
  telegramChatInputSchema,
} from "@et/contracts"
import { Body, Controller, Get, Inject, Put } from "@nestjs/common"
import { Session, type UserSession } from "@thallesp/nestjs-better-auth"
import { ProfileService } from "./profile.service.js"

@Controller("profile")
export class ProfileController {
  constructor(
    @Inject(ProfileService) private readonly profiles: ProfileService
  ) {}

  @Get()
  @UsePermision("read", "CandidateProfile")
  get() {
    return this.profiles.get()
  }

  @Get("telegram")
  @UsePermision("read", "CandidateProfile")
  getTelegram(@Session() session: UserSession) {
    return this.profiles.getTelegramChat(session.user.id)
  }

  @Put("telegram")
  @UsePermision("update", "CandidateProfile")
  saveTelegram(
    @Session() session: UserSession,
    @Body({ schema: telegramChatInputSchema }) body: TelegramChatInput
  ) {
    return this.profiles.saveTelegramChat(session.user.id, body)
  }

  @Put()
  @UsePermision("update", "CandidateProfile")
  save(
    @Session() session: UserSession,
    @Body({ schema: profileInputSchema }) body: ProfileInput
  ) {
    return this.profiles.save(session.user.id, body)
  }
}

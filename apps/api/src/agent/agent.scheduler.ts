import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common"
import { env } from "../env.js"
import { BotService } from "./bot.service.js"
import { JobsService } from "./jobs.service.js"
import { RemindersService } from "./reminders.service.js"

/**
 * Reads the configured channels on an interval, every
 * AGENT_INGEST_MINUTES minute(s) and 5 by default. Setting it to 0 switches
 * the loop off, so scans only happen when the button is pressed.
 *
 * Closing-date reminders run on their own timer because they must keep working
 * when scanning is disabled.
 */
@Injectable()
export class AgentScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AgentScheduler.name)
  private timer: NodeJS.Timeout | undefined
  private reminderTimer: NodeJS.Timeout | undefined
  private running = false
  private reminding = false

  constructor(
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(RemindersService) private readonly reminders: RemindersService,
    @Inject(BotService) private readonly bot: BotService
  ) {}

  onModuleInit() {
    const minutes = env.AGENT_INGEST_MINUTES
    if (minutes > 0) {
      this.logger.log(`Scanning Telegram channels every ${minutes} minute(s).`)
      // Scan once at start: a restart should not cost a whole interval.
      void this.tick()
      this.timer = setInterval(() => void this.tick(), minutes * 60_000)
      this.timer.unref?.()
    } else {
      // Silence here used to read as "slow", when scanning was simply off.
      this.logger.warn(
        "Automatic scanning is off (AGENT_INGEST_MINUTES=0). Set it to a number of minutes, then restart, to find postings without pressing Scan."
      )
    }

    const reminderMinutes = env.DEADLINE_CHECK_MINUTES
    if (reminderMinutes > 0 && this.reminders.enabled) {
      this.logger.log(
        `Checking closing dates every ${reminderMinutes} minute(s).`
      )
      void this.checkDeadlines()
      this.reminderTimer = setInterval(
        () => void this.checkDeadlines(),
        reminderMinutes * 60_000
      )
      this.reminderTimer.unref?.()
    }

    // The command bot runs on its own token, so the agent stays usable from a
    // phone even when scanning and reminders are off.
    this.bot.start()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
    if (this.reminderTimer) clearInterval(this.reminderTimer)
  }

  private async tick() {
    if (this.running) return
    this.running = true
    try {
      // One scan per account: each workspace has its own profile, channels
      // and postings, so one account's settings never read for another.
      const summaries = await this.jobs.ingestAll()
      for (const summary of summaries) {
        this.logger.log(
          `Ingest finished: ${summary.added} new from ${summary.fetched} messages.`
        )
        for (const warning of summary.warnings) this.logger.warn(warning)
      }
      // Announce anything newly ingested that already closes soon.
      await this.checkDeadlines()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.warn(`Ingest skipped: ${message}`)
    } finally {
      this.running = false
    }
  }

  private async checkDeadlines() {
    if (this.reminding) return
    this.reminding = true
    try {
      // Clear the chat of postings that have closed, then warn about the rest.
      await this.reminders.clearExpired()
      await this.reminders.run()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.warn(`Closing-date check skipped: ${message}`)
    } finally {
      this.reminding = false
    }
  }
}

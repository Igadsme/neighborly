import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { EMAIL_DELIVERY, EmailSender } from './email-sender'

export interface OutboxEmailRow {
  id: string
  toEmail: string
  subject: string
  body: string
  attempts: number
}

/**
 * Delivers persisted outbound emails from the `EmailOutbox` through the real
 * provider.
 *
 * The design point mirrors `NotificationWorker`: a poller over durable rows,
 * not an in-process emitter. The app writes a verification or password-reset
 * email to the outbox in the same request that created the token, so a crash
 * between token creation and delivery can never lose the message. Delivery is
 * at-least-once via a conditional claim (`PENDING` -> `PROCESSING`), and a
 * failure schedules a retry with exponential backoff capped so a poison message
 * cannot spin forever.
 */
@Injectable()
export class EmailOutboxWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EmailOutboxWorker.name)
  private running = false
  private timer?: NodeJS.Timeout
  private readonly pollMs = Number(process.env.EMAIL_OUTBOX_POLL_MS ?? 5_000)

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_DELIVERY) private readonly sender: EmailSender
  ) {}

  onModuleInit() {
    // A first drain shortly after boot, then a steady interval. The interval
    // is intentionally modest: correctness comes from the rows, not from how
    // often they are polled.
    const intervalMs = this.pollMs
    if (Number.isFinite(intervalMs) && intervalMs > 0) {
      this.timer = setInterval(() => void this.tick(), intervalMs)
      // Do not hold the process open purely for the poller.
      this.timer.unref?.()
    }
    void this.tick()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  /**
   * Runs one drain over the outbox. Exposed so a caller (or a test) can drain
   * on demand and assert the result. Returns the number of outbox rows
   * processed.
   */
  async tick(): Promise<number> {
    let processed = 0
    try {
      processed += await this.drain(50)
    } catch (error) {
      this.logger.error('email outbox drain failed', error as Error)
    }
    return processed
  }

  /**
   * Claims and delivers a batch. Safe to call concurrently: claiming uses a
   * conditional update, so two workers cannot take the same rows.
   */
  async drain(limit = 50): Promise<number> {
    if (this.running) return 0
    this.running = true
    try {
      const claimed = await this.claim(limit)
      for (const row of claimed) {
        try {
          await this.sender.send({ to: row.toEmail, subject: row.subject, body: row.body })
          await this.prisma.emailOutbox.update({
            where: { id: row.id },
            data: { status: 'DELIVERED', processedAt: new Date(), attempts: { increment: 1 } }
          })
        } catch (error) {
          const attempts = row.attempts + 1
          // Exponential backoff, capped, so a poison message cannot spin.
          const backoffMinutes = Math.min(60, 2 ** Math.min(attempts, 6))
          await this.prisma.emailOutbox.update({
            where: { id: row.id },
            data: {
              status: attempts >= 5 ? 'FAILED' : 'PENDING',
              attempts,
              availableAt: new Date(Date.now() + backoffMinutes * 60_000),
              lastError: String(error).slice(0, 500)
            }
          })
          this.logger.error(`email "${row.subject}" failed on attempt ${attempts}`, error as Error)
        }
      }
      return claimed.length
    } finally {
      this.running = false
    }
  }

  /**
   * Selects candidates then claims each with a conditional update. The
   * `status: 'PENDING'` predicate is what makes concurrent workers safe.
   */
  private async claim(limit: number) {
    const candidates = await this.prisma.emailOutbox.findMany({
      where: { status: 'PENDING', availableAt: { lte: new Date() } },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true, toEmail: true, subject: true, body: true, attempts: true }
    })

    const claimed: OutboxEmailRow[] = []
    for (const row of candidates) {
      const result = await this.prisma.emailOutbox.updateMany({
        where: { id: row.id, status: 'PENDING' },
        data: { status: 'PROCESSING' }
      })
      if (result.count === 1) claimed.push(row)
    }
    return claimed
  }
}

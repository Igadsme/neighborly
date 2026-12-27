import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { OutboxTable, drainOutbox, dueOutboxRows } from '../events/outbox-queue'
import { PrismaService } from '../prisma/prisma.service'
import { EMAIL_DELIVERY, EmailDelivery, EmailSender } from './email-sender'

export interface OutboxEmailRow {
  id: string
  toEmail: string
  subject: string
  body: string
  headers?: unknown
  status: string
  attempts: number
  availableAt: Date
}

/**
 * Delivers persisted outbound emails from the `EmailOutbox` through the real
 * provider.
 *
 * The design point mirrors `NotificationWorker`: a poller over durable rows,
 * not an in-process emitter. The app writes a verification or password-reset
 * email to the outbox in the same request that created the token, so a crash
 * between token creation and delivery can never lose the message. Delivery is
 * at-least-once: a claim (`PENDING` -> `PROCESSING`) is a lease, so a message
 * whose worker was killed is picked up again once the lease ends, and a
 * failure schedules a retry with capped exponential backoff. See
 * `events/outbox-queue.ts`. The row id is passed to the provider as an
 * idempotency key, so a resend after a crash does not reach the member twice.
 */
@Injectable()
export class EmailOutboxWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EmailOutboxWorker.name)
  private running = false
  private stopping = false
  private timer?: NodeJS.Timeout
  private warnedUnconfigured = false
  private readonly pollMs = Number(process.env.EMAIL_OUTBOX_POLL_MS ?? 5_000)

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_DELIVERY) private readonly sender: EmailSender & Partial<Pick<EmailDelivery, 'provider'>>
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
    this.stopping = true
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
   * Delivers up to `limit` due messages. Safe to call concurrently: claiming
   * uses a conditional update, so two workers cannot take the same row.
   */
  async drain(limit = 50): Promise<number> {
    if (this.running) return 0
    // With no provider set, every message stays PENDING with its attempts
    // untouched, so it goes out once a key is added instead of being used
    // up against a blank one.
    if (this.sender.provider === 'none') {
      if (!this.warnedUnconfigured) {
        this.warnedUnconfigured = true
        const waiting = await this.prisma.emailOutbox.count({ where: { status: 'PENDING' } })
        this.logger.warn(`No email provider is configured. ${waiting} email(s) are waiting in the outbox. See docs/EMAIL_DELIVERY.md.`)
      }
      return 0
    }
    this.running = true
    try {
      return await drainOutbox<OutboxEmailRow>({
        table: this.table,
        limit,
        handle: row =>
          this.sender.send({
            to: row.toEmail,
            subject: row.subject,
            body: row.body,
            headers: stringHeaders(row.headers),
            idempotencyKey: `email-outbox/${row.id}`
          }),
        onFailure: (row, attempts, error) =>
          this.logger.error(`email "${row.subject}" failed on attempt ${attempts}`, error as Error),
        shouldStop: () => this.stopping
      })
    } finally {
      this.running = false
    }
  }

  private readonly table: OutboxTable<OutboxEmailRow> = {
    findDue: (now, limit) =>
      this.prisma.emailOutbox.findMany({
        where: dueOutboxRows(now),
        orderBy: { createdAt: 'asc' },
        take: limit,
        select: {
          id: true,
          toEmail: true,
          subject: true,
          body: true,
          headers: true,
          status: true,
          attempts: true,
          availableAt: true
        }
      }),
    updateMany: args => this.prisma.emailOutbox.updateMany(args)
  }
}

/** Only plain string headers are passed on, whatever the column holds. */
function stringHeaders(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const entries = Object.entries(value as Record<string, unknown>).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string' && /^[A-Za-z0-9-]+$/.test(entry[0])
  )
  return entries.length ? Object.fromEntries(entries) : undefined
}

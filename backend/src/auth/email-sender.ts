import { Injectable } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'

/**
 * Provider-neutral email delivery.
 *
 * Nothing in this module ever writes a verification or reset link to the
 * application log. `OutboxEmailSender` persists the message instead, which
 * is the integration point a real provider (SES, Postmark, Resend, ...)
 * attaches to by draining `EmailOutbox`. See docs/EMAIL_DELIVERY.md for
 * the production configuration requirement.
 */
export interface OutboundEmail {
  to: string
  subject: string
  body: string
  /** Stable across retries of one message, so the provider can drop a repeat. */
  idempotencyKey?: string
}

/** A hung provider call must end well inside the outbox lease. */
const PROVIDER_TIMEOUT_MS = 15_000

export const EMAIL_SENDER = Symbol('EMAIL_SENDER')

export const EMAIL_DELIVERY = Symbol('EMAIL_DELIVERY')

export interface EmailSender {
  send(message: OutboundEmail): Promise<void>
}

/**
 * The real delivery transport used by the email outbox drainer. Outbox rows
 * are persisted while the app runs with `EMAIL_SENDER=outbox`; this sender is
 * the integration point that carries those rows to a live provider such as
 * Resend. Delivery never re-enters the outbox, so a drainer retry cannot
 * loop.
 */
export function buildDeliveryEmailSender(env: NodeJS.ProcessEnv = process.env): EmailSender {
  return new ResendEmailSender(env.RESEND_API_KEY ?? '', env.EMAIL_FROM ?? '')
}

@Injectable()
export class OutboxEmailSender implements EmailSender {
  constructor(private readonly prisma: PrismaService) {}

  async send(message: OutboundEmail) {
    await this.prisma.emailOutbox.create({
      data: { toEmail: message.to, subject: message.subject, body: message.body }
    })
  }
}

/**
 * Local-development adapter. Writes to stdout so a developer can copy the
 * link, but only when EMAIL_SENDER is explicitly `console`. Production
 * startup refuses `console` so a live link can never reach a log stream.
 */
@Injectable()
export class ConsoleEmailSender implements EmailSender {
  async send(message: OutboundEmail) {
    process.stdout.write(`[email] to=${message.to} subject=${message.subject}\n${message.body}\n`)
  }
}

/**
 * Production email transport via the Resend HTTP API. Bound when
 * `EMAIL_SENDER=resend`; env validation refuses to boot this sender without a
 * usable provider key and from address, and refuses `console` in production.
 */
export class ResendEmailSender implements EmailSender {
  private readonly apiKey: string
  private readonly from: string

  constructor(apiKey: string, from: string) {
    this.apiKey = apiKey
    this.from = from
  }

  async send(message: OutboundEmail): Promise<void> {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        ...(message.idempotencyKey ? { 'Idempotency-Key': message.idempotencyKey } : {}),
      },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      body: JSON.stringify({
        from: this.from,
        to: [message.to],
        subject: message.subject,
        text: message.body,
      }),
    })
    if (!response.ok) {
      throw new Error(`Email provider rejected the message "${message.subject}" with status ${response.status}`)
    }
  }
}

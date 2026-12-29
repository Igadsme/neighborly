import { Injectable } from '@nestjs/common'
import { createTransport, type Transporter } from 'nodemailer'
import { PrismaService } from '../prisma/prisma.service'

/**
 * Provider-neutral email delivery.
 *
 * Nothing in this module ever writes a verification or reset link to the
 * application log. `OutboxEmailSender` persists the message instead, and the
 * `EmailOutboxWorker` carries it to whichever provider the environment names:
 * Resend through its HTTP API, or any provider that offers SMTP (Postmark,
 * Amazon SES, Mailgun, SendGrid, Resend's own SMTP relay and others). With no
 * provider set, messages wait in the outbox and go out once one is set. See
 * docs/EMAIL_DELIVERY.md.
 */
export interface OutboundEmail {
  to: string
  subject: string
  body: string
  /** Stable across retries of one message, so the provider can drop a repeat. */
  idempotencyKey?: string
  /** Extra headers, such as List-Unsubscribe on notification emails. */
  headers?: Record<string, string>
}

/** A hung provider call must end well inside the outbox lease. */
const PROVIDER_TIMEOUT_MS = 15_000

export const EMAIL_SENDER = Symbol('EMAIL_SENDER')

export const EMAIL_DELIVERY = Symbol('EMAIL_DELIVERY')

export interface EmailSender {
  send(message: OutboundEmail): Promise<void>
}

export type EmailProvider = 'resend' | 'smtp' | 'none'

/** What actually carries a message out of the process. */
export interface EmailDelivery extends EmailSender {
  readonly provider: EmailProvider
}

/**
 * Which provider delivers email. `EMAIL_PROVIDER` wins when it is set.
 * Otherwise a Resend key means Resend, an SMTP URL means SMTP, and nothing
 * means no delivery yet.
 */
export function emailProvider(env: NodeJS.ProcessEnv = process.env): EmailProvider {
  const named = (env.EMAIL_PROVIDER ?? '').trim().toLowerCase()
  if (named === 'resend' || named === 'smtp' || named === 'none') return named
  if (env.EMAIL_SENDER === 'resend') return 'resend'
  if ((env.RESEND_API_KEY ?? '').trim()) return 'resend'
  if ((env.SMTP_URL ?? '').trim()) return 'smtp'
  return 'none'
}

/**
 * The real delivery transport used by the email outbox drainer. Delivery never
 * re-enters the outbox, so a drainer retry cannot loop.
 */
export function buildDeliveryEmailSender(env: NodeJS.ProcessEnv = process.env): EmailDelivery {
  switch (emailProvider(env)) {
    case 'resend':
      return new ResendEmailSender(env.RESEND_API_KEY ?? '', env.EMAIL_FROM ?? '')
    case 'smtp':
      return new SmtpEmailSender(env.SMTP_URL ?? '', env.EMAIL_FROM ?? '')
    default:
      return new UnconfiguredEmailDelivery()
  }
}

@Injectable()
export class OutboxEmailSender implements EmailSender {
  constructor(private readonly prisma: PrismaService) {}

  async send(message: OutboundEmail) {
    await this.prisma.emailOutbox.create({
      data: {
        toEmail: message.to,
        subject: message.subject,
        body: message.body,
        ...(message.headers ? { headers: message.headers } : {})
      }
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

/** Thrown when a message would be sent while no provider is set. */
export class EmailDeliveryNotConfigured extends Error {
  constructor() {
    super('No email provider is configured')
  }
}

/**
 * Stands in for a provider until one is set. The outbox worker sees
 * `provider === 'none'` and leaves every message waiting instead of using up
 * its attempts, so nothing is lost and nothing is sent with a blank key.
 */
export class UnconfiguredEmailDelivery implements EmailDelivery {
  readonly provider = 'none' as const

  async send(): Promise<void> {
    throw new EmailDeliveryNotConfigured()
  }
}

/**
 * Production email transport via the Resend HTTP API. Env validation refuses
 * to boot it without a usable provider key and from address.
 */
export class ResendEmailSender implements EmailDelivery {
  readonly provider = 'resend' as const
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
        ...(message.headers && Object.keys(message.headers).length ? { headers: message.headers } : {}),
      }),
    })
    if (!response.ok) {
      throw new Error(`Email provider rejected the message "${message.subject}" with status ${response.status}`)
    }
  }
}

/**
 * Any provider that speaks SMTP. `SMTP_URL` carries the host, port and
 * credentials, for example `smtps://user:password@smtp.example.com:465`.
 * Use `smtps://` (TLS from the start) or `smtp://` on port 587, which
 * upgrades with STARTTLS. Certificates are always checked.
 */
export class SmtpEmailSender implements EmailDelivery {
  readonly provider = 'smtp' as const
  private readonly transport: Pick<Transporter, 'sendMail'>
  private readonly from: string

  constructor(url: string, from: string, transport?: Pick<Transporter, 'sendMail'>) {
    this.from = from
    this.transport =
      transport ??
      createTransport({
        url,
        connectionTimeout: PROVIDER_TIMEOUT_MS,
        greetingTimeout: PROVIDER_TIMEOUT_MS,
        socketTimeout: PROVIDER_TIMEOUT_MS,
      })
  }

  async send(message: OutboundEmail): Promise<void> {
    await this.transport.sendMail({
      from: this.from,
      to: message.to,
      subject: message.subject,
      text: message.body,
      ...(message.headers ? { headers: message.headers } : {}),
      // A stable Message-ID lets a provider or mailbox that keys on it drop a
      // retried copy. SMTP has no idempotency key of its own.
      ...(message.idempotencyKey ? { messageId: smtpMessageId(message.idempotencyKey, this.from) } : {}),
    })
  }
}

/** `email-outbox/<id>` becomes `<email-outbox.<id>@sender-domain>`. */
export function smtpMessageId(idempotencyKey: string, from: string) {
  const address = from.includes('<') ? from.slice(from.indexOf('<') + 1, from.lastIndexOf('>')) : from
  const domain = address.split('@')[1]?.trim() || 'neighborly.invalid'
  return `<${idempotencyKey.replace(/[^A-Za-z0-9.-]/g, '.')}@${domain}>`
}

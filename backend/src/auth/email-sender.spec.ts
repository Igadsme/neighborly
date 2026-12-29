import {
  ConsoleEmailSender,
  EmailDeliveryNotConfigured,
  OutboxEmailSender,
  ResendEmailSender,
  SmtpEmailSender,
  buildDeliveryEmailSender,
  emailProvider,
  smtpMessageId
} from './email-sender'

describe('email senders', () => {
  describe('OutboxEmailSender', () => {
    it('persists the outbound message to the email outbox', async () => {
      const create = jest.fn().mockResolvedValue({ id: 'outbox-1' })
      const sender = new OutboxEmailSender({ emailOutbox: { create } } as never)

      await sender.send({ to: 'member@example.com', subject: 'Verify your email', body: 'Verify: https://app.example.test/?verify=token' })

      expect(create).toHaveBeenCalledWith({
        data: { toEmail: 'member@example.com', subject: 'Verify your email', body: 'Verify: https://app.example.test/?verify=token' }
      })
    })
  })

  describe('ConsoleEmailSender', () => {
    it('writes the message to stdout', async () => {
      const write = jest.fn()
      const originalWrite = process.stdout.write.bind(process.stdout)
      Object.defineProperty(process.stdout, 'write', { value: write, configurable: true })
      try {
        await new ConsoleEmailSender().send({ to: 'member@example.com', subject: 'Reset your password', body: 'Reset: https://app.example.test/?reset=token' })
      } finally {
        Object.defineProperty(process.stdout, 'write', { value: originalWrite, configurable: true })
      }
      expect(write).toHaveBeenCalled()
      expect(write.mock.calls[0][0]).toContain('Reset your password')
    })
  })

  describe('ResendEmailSender', () => {
    const originalFetch = globalThis.fetch

    afterEach(() => {
      globalThis.fetch = originalFetch as typeof fetch
      jest.restoreAllMocks()
    })

    it('sends the message through the Resend HTTP API', async () => {
      const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200 })
      globalThis.fetch = fetchMock as unknown as typeof fetch

      const sender = new ResendEmailSender('re_test_key_9f8e7d6c5b4a3', 'no-reply@example.com')
      await sender.send({ to: 'member@example.com', subject: 'Verify your email', body: 'Verify: https://app.example.test/?verify=token' })

      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(url).toBe('https://api.resend.com/emails')
      expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer re_test_key_9f8e7d6c5b4a3')
      expect(JSON.parse(String(init.body))).toEqual({
        from: 'no-reply@example.com',
        to: ['member@example.com'],
        subject: 'Verify your email',
        text: 'Verify: https://app.example.test/?verify=token',
      })
    })

    it('passes the idempotency key on and bounds the call with a timeout', async () => {
      const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200 })
      globalThis.fetch = fetchMock as unknown as typeof fetch

      const sender = new ResendEmailSender('re_test_key_9f8e7d6c5b4a3', 'no-reply@example.com')
      await sender.send({ to: 'member@example.com', subject: 'Hi', body: 'Hi', idempotencyKey: 'email-outbox/1' })

      const init = fetchMock.mock.calls[0][1] as RequestInit
      expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe('email-outbox/1')
      expect(init.signal).toBeInstanceOf(AbortSignal)
    })

    it('rejects when the provider rejects the message', async () => {
      globalThis.fetch = jest.fn().mockResolvedValue({ ok: false, status: 422 }) as unknown as typeof fetch

      const sender = new ResendEmailSender('re_test_key_9f8e7d6c5b4a3', 'no-reply@example.com')

      await expect(
        sender.send({ to: 'member@example.com', subject: 'Verify your email', body: 'Verify: https://app.example.test/?verify=token' })
      ).rejects.toThrow('Email provider rejected the message "Verify your email" with status 422')
    })
  })

  describe('provider selection', () => {
    it('uses the explicit choice first, then whichever key is present, else holds mail', () => {
      expect(emailProvider({ EMAIL_PROVIDER: 'none', RESEND_API_KEY: 're_x' })).toBe('none')
      expect(emailProvider({ EMAIL_PROVIDER: 'smtp', RESEND_API_KEY: 're_x' })).toBe('smtp')
      expect(emailProvider({ EMAIL_SENDER: 'resend' })).toBe('resend')
      expect(emailProvider({ RESEND_API_KEY: 're_x' })).toBe('resend')
      expect(emailProvider({ SMTP_URL: 'smtps://u:p@smtp.example.com' })).toBe('smtp')
      expect(emailProvider({})).toBe('none')
    })

    it('builds a delivery that refuses to send when no provider is set', async () => {
      const delivery = buildDeliveryEmailSender({})
      expect(delivery.provider).toBe('none')
      await expect(delivery.send({ to: 'a@example.com', subject: 's', body: 'b' })).rejects.toBeInstanceOf(EmailDeliveryNotConfigured)
      expect(buildDeliveryEmailSender({ SMTP_URL: 'smtps://u:p@smtp.example.com', EMAIL_FROM: 'no-reply@example.com' }).provider).toBe('smtp')
    })
  })

  describe('SmtpEmailSender', () => {
    it('sends plain text with headers and a stable Message-ID for retries', async () => {
      const sendMail = jest.fn().mockResolvedValue({ messageId: 'x' })
      const sender = new SmtpEmailSender('smtps://u:p@smtp.example.com:465', 'Neighborly <no-reply@mail.example.com>', { sendMail } as never)
      await sender.send({
        to: 'member@example.com',
        subject: 'Hello',
        body: 'Body',
        idempotencyKey: 'email-outbox/abc-123',
        headers: { 'List-Unsubscribe': '<https://x.example/u>' }
      })
      expect(sendMail).toHaveBeenCalledWith({
        from: 'Neighborly <no-reply@mail.example.com>',
        to: 'member@example.com',
        subject: 'Hello',
        text: 'Body',
        headers: { 'List-Unsubscribe': '<https://x.example/u>' },
        messageId: '<email-outbox.abc-123@mail.example.com>'
      })
    })

    it('rejects when the SMTP server rejects the message', async () => {
      const sendMail = jest.fn().mockRejectedValue(new Error('550 rejected'))
      const sender = new SmtpEmailSender('smtps://u:p@smtp.example.com:465', 'no-reply@example.com', { sendMail } as never)
      await expect(sender.send({ to: 'a@example.com', subject: 's', body: 'b' })).rejects.toThrow('550 rejected')
    })

    it('derives the Message-ID domain from a bare or named from address', () => {
      expect(smtpMessageId('email-outbox/1', 'no-reply@example.com')).toBe('<email-outbox.1@example.com>')
      expect(smtpMessageId('email-outbox/1', 'Name <a@b.example>')).toBe('<email-outbox.1@b.example>')
    })
  })
})

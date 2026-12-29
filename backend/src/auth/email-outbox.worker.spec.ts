import { OUTBOX_LEASE_MS } from '../events/outbox-queue'
import { EmailOutboxWorker, OutboxEmailRow } from './email-outbox.worker'
import { EmailSender } from './email-sender'
import { PrismaService } from '../prisma/prisma.service'

describe('EmailOutboxWorker', () => {
  const findMany = jest.fn()
  const updateMany = jest.fn()
  const senderSend = jest.fn()
  const sender = { send: senderSend } as unknown as EmailSender
  const availableAt = new Date('2026-01-01T00:00:00.000Z')

  function row(overrides: Partial<OutboxEmailRow> = {}): OutboxEmailRow {
    return {
      id: 'email-1',
      toEmail: 'member@example.com',
      subject: 'Verify your email',
      body: 'Verify: https://app.example.test/?verify=token',
      status: 'PENDING',
      attempts: 0,
      availableAt,
      ...overrides
    }
  }

  function prisma() {
    return { emailOutbox: { findMany, updateMany } } as unknown as PrismaService
  }

  /** The claim is the first write and the outcome is the second. */
  function write(index: number) {
    return updateMany.mock.calls[index][0] as {
      where: { id: string; status: string; availableAt: Date }
      data: { status: string; attempts?: number; availableAt: Date }
    }
  }

  beforeEach(() => {
    jest.clearAllMocks()
    senderSend.mockReset()
    senderSend.mockResolvedValue(undefined)
    updateMany.mockReset()
    updateMany.mockResolvedValue({ count: 1 })
  })

  it('delivers a claimed outbox row through the provider and marks it delivered', async () => {
    findMany.mockResolvedValue([row()])
    const worker = new EmailOutboxWorker(prisma(), sender)
    const before = Date.now()

    await expect(worker.drain(10)).resolves.toBe(1)

    // Due rows include claims whose lease ran out, not only PENDING ones.
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: { in: ['PENDING', 'PROCESSING'] }, availableAt: { lte: expect.any(Date) } },
        orderBy: { createdAt: 'asc' },
        take: 10
      })
    )
    const claim = write(0)
    expect(claim).toEqual({
      where: { id: 'email-1', status: 'PENDING', availableAt },
      data: { status: 'PROCESSING', attempts: 1, availableAt: expect.any(Date) }
    })
    expect(claim.data.availableAt.getTime()).toBeGreaterThanOrEqual(before + OUTBOX_LEASE_MS)
    expect(senderSend).toHaveBeenCalledWith({
      to: 'member@example.com',
      subject: 'Verify your email',
      body: 'Verify: https://app.example.test/?verify=token',
      idempotencyKey: 'email-outbox/email-1'
    })
    // Only the holder of this exact lease may record the outcome.
    expect(write(1)).toEqual({
      where: { id: 'email-1', status: 'PROCESSING', availableAt: claim.data.availableAt },
      data: {
        status: 'DELIVERED',
        processedAt: expect.any(Date),
        availableAt: expect.any(Date),
        lastError: null
      }
    })
  })

  it('claims each row only when it is about to be sent', async () => {
    findMany.mockResolvedValue([row(), row({ id: 'email-2' })])
    const claimedAtSend: number[] = []
    senderSend.mockImplementation(async () => {
      claimedAtSend.push(updateMany.mock.calls.filter(([arg]) => arg.data.status === 'PROCESSING').length)
    })
    await expect(new EmailOutboxWorker(prisma(), sender).drain(10)).resolves.toBe(2)
    expect(claimedAtSend).toEqual([1, 2])
  })

  it('does not send a row another worker claimed first', async () => {
    findMany.mockResolvedValue([row()])
    updateMany.mockResolvedValue({ count: 0 })
    await expect(new EmailOutboxWorker(prisma(), sender).drain(10)).resolves.toBe(0)
    expect(senderSend).not.toHaveBeenCalled()
  })

  it('takes on no new row once shutdown starts', async () => {
    findMany.mockResolvedValue([row(), row({ id: 'email-2' })])
    const worker = new EmailOutboxWorker(prisma(), sender)
    senderSend.mockImplementation(async () => worker.onModuleDestroy())
    await expect(worker.drain(10)).resolves.toBe(1)
    expect(senderSend).toHaveBeenCalledTimes(1)
  })

  it('does not count a sent email as failed when recording the delivery fails', async () => {
    findMany.mockResolvedValue([row()])
    updateMany.mockResolvedValueOnce({ count: 1 }).mockRejectedValueOnce(new Error('database down'))
    await expect(new EmailOutboxWorker(prisma(), sender).drain(10)).rejects.toThrow('database down')
    // No write puts it back to PENDING, which would send it again shortly.
    expect(updateMany).toHaveBeenCalledTimes(2)
  })

  it('marks a failed delivery PENDING with exponential backoff and retries later', async () => {
    findMany.mockResolvedValue([row({ attempts: 1 })])
    senderSend.mockRejectedValue(new Error('provider unavailable'))
    const worker = new EmailOutboxWorker(prisma(), sender)

    await expect(worker.drain(10)).resolves.toBe(1)

    expect(write(0).data.attempts).toBe(2)
    expect(write(1).data).toEqual({
      status: 'PENDING',
      availableAt: expect.any(Date),
      lastError: 'Error: provider unavailable'
    })
    const backoffMs = write(1).data.availableAt.getTime() - Date.now()
    // Exponential backoff: 2 ** attempts minutes, capped at 60.
    expect(backoffMs).toBeGreaterThan(3 * 60_000)
    expect(backoffMs).toBeLessThanOrEqual(4 * 60_000)
  })

  it('marks a delivery FAILED once attempts reach the retry ceiling', async () => {
    findMany.mockResolvedValue([row({ attempts: 4 })])
    senderSend.mockRejectedValue(new Error('provider unavailable'))
    const worker = new EmailOutboxWorker(prisma(), sender)

    await expect(worker.drain(10)).resolves.toBe(1)

    expect(write(0).data.attempts).toBe(5)
    expect(write(1).data).toMatchObject({ status: 'FAILED', lastError: 'Error: provider unavailable' })
  })

  it('does nothing when the outbox has no claimable rows', async () => {
    findMany.mockResolvedValue([])
    const worker = new EmailOutboxWorker(prisma(), sender)
    await expect(worker.drain(10)).resolves.toBe(0)
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('holds mail untouched while no provider is configured, and says so once', async () => {
    const count = jest.fn().mockResolvedValue(3)
    const warn = jest.fn()
    const unconfigured = { provider: 'none' as const, send: senderSend }
    const worker = new EmailOutboxWorker({ emailOutbox: { findMany, updateMany, count } } as unknown as PrismaService, unconfigured)
    ;(worker as unknown as { logger: { warn: typeof warn } }).logger = { warn } as never
    await expect(worker.drain(10)).resolves.toBe(0)
    await expect(worker.drain(10)).resolves.toBe(0)
    expect(findMany).not.toHaveBeenCalled()
    expect(updateMany).not.toHaveBeenCalled()
    expect(senderSend).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('passes stored string headers on to the provider and drops anything else', async () => {
    findMany.mockResolvedValue([
      row({ headers: { 'List-Unsubscribe': '<https://app.example.test/api/v1/email/unsubscribe?u=1&t=2>', 'Bad Header': 'x', Count: 3 } })
    ])
    await new EmailOutboxWorker(prisma(), sender).drain(10)
    expect(senderSend.mock.calls[0][0].headers).toEqual({ 'List-Unsubscribe': '<https://app.example.test/api/v1/email/unsubscribe?u=1&t=2>' })
  })
})

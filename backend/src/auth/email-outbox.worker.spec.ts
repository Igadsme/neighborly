import { EmailOutboxWorker, OutboxEmailRow } from './email-outbox.worker'
import { EmailSender } from './email-sender'
import { PrismaService } from '../prisma/prisma.service'

describe('EmailOutboxWorker', () => {
  const findMany = jest.fn()
  const updateMany = jest.fn()
  const update = jest.fn()
  const senderSend = jest.fn()
  const sender = { send: senderSend } as unknown as EmailSender

  function row(overrides: Partial<OutboxEmailRow> = {}): OutboxEmailRow {
    return {
      id: 'email-1',
      toEmail: 'member@example.com',
      subject: 'Verify your email',
      body: 'Verify: https://app.example.test/?verify=token',
      attempts: 0,
      ...overrides
    }
  }

  function prisma() {
    return { emailOutbox: { findMany, updateMany, update } } as unknown as PrismaService
  }

  beforeEach(() => {
    jest.clearAllMocks()
    senderSend.mockReset()
    senderSend.mockResolvedValue(undefined)
    update.mockResolvedValue({})
    updateMany.mockResolvedValue({ count: 1 })
  })

  it('delivers a claimed outbox row through the provider and marks it delivered', async () => {
    findMany.mockResolvedValue([row()])
    const worker = new EmailOutboxWorker(prisma(), sender)

    await expect(worker.drain(10)).resolves.toBe(1)

    expect(findMany).toHaveBeenCalledWith({
      where: { status: 'PENDING', availableAt: { lte: expect.any(Date) } },
      orderBy: { createdAt: 'asc' },
      take: 10,
      select: { id: true, toEmail: true, subject: true, body: true, attempts: true }
    })
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'email-1', status: 'PENDING' },
      data: { status: 'PROCESSING' }
    })
    expect(senderSend).toHaveBeenCalledWith({
      to: 'member@example.com',
      subject: 'Verify your email',
      body: 'Verify: https://app.example.test/?verify=token'
    })
    expect(update).toHaveBeenCalledWith({
      where: { id: 'email-1' },
      data: {
        status: 'DELIVERED',
        processedAt: expect.any(Date),
        attempts: { increment: 1 }
      }
    })
  })

  it('marks a failed delivery PENDING with exponential backoff and retries later', async () => {
    findMany.mockResolvedValue([row({ attempts: 1 })])
    senderSend.mockRejectedValue(new Error('provider unavailable'))
    const worker = new EmailOutboxWorker(prisma(), sender)

    await expect(worker.drain(10)).resolves.toBe(1)

    expect(update).toHaveBeenCalledWith({
      where: { id: 'email-1' },
      data: {
        status: 'PENDING',
        attempts: 2,
        availableAt: expect.any(Date),
        lastError: 'Error: provider unavailable'
      }
    })
    const updateArg = update.mock.calls[0][0] as { data: { availableAt: Date } }
    const backoffMs = updateArg.data.availableAt.getTime() - Date.now()
    // Exponential backoff: 2 ** attempts minutes, capped at 60.
    expect(backoffMs).toBeGreaterThan(0)
    expect(backoffMs).toBeLessThanOrEqual(60 * 60 * 1000)
  })

  it('marks a delivery FAILED once attempts reach the retry ceiling', async () => {
    findMany.mockResolvedValue([row({ attempts: 4 })])
    senderSend.mockRejectedValue(new Error('provider unavailable'))
    const worker = new EmailOutboxWorker(prisma(), sender)

    await expect(worker.drain(10)).resolves.toBe(1)

    expect(update).toHaveBeenCalledWith({
      where: { id: 'email-1' },
      data: {
        status: 'FAILED',
        attempts: 5,
        availableAt: expect.any(Date),
        lastError: 'Error: provider unavailable'
      }
    })
  })

  it('does nothing when the outbox has no claimable rows', async () => {
    findMany.mockResolvedValue([])
    const worker = new EmailOutboxWorker(prisma(), sender)
    await expect(worker.drain(10)).resolves.toBe(0)
    expect(updateMany).not.toHaveBeenCalled()
  })
})

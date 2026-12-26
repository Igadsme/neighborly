import { randomUUID } from 'node:crypto'
import { EmailOutboxWorker } from '../auth/email-outbox.worker'
import { EmailSender, OutboundEmail } from '../auth/email-sender'
import { createTestPrisma, drainUntilDelivered } from '../common/testing/integration-fixtures'
import { MessagingGateway } from '../messaging/messaging.gateway'
import { NotificationWorker } from '../notifications/notification-worker'
import { PrismaService } from '../prisma/prisma.service'
import { DOMAIN_EVENTS } from './domain-events'

/**
 * A process killed partway through a batch must not lose what it had claimed.
 *
 * A crash is reproduced by leaving a worker stuck inside delivery for good and
 * carrying on with a new one, which is the database state SIGKILL leaves
 * behind. The lease is ended by moving `availableAt` into the past instead of
 * waiting for it.
 */
describe('Outbox recovery after a crash, against real PostgreSQL', () => {
  let prisma: PrismaService

  beforeAll(async () => {
    prisma = createTestPrisma()
    await prisma.$connect()
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  const past = () => new Date(Date.now() - 1_000)

  function deferred() {
    let resolve!: () => void
    const promise = new Promise<void>(done => {
      resolve = done
    })
    return { promise, resolve }
  }

  describe('emails', () => {
    beforeEach(async () => {
      await prisma.emailOutbox.deleteMany()
    })

    async function queue(count: number) {
      const ids = Array.from({ length: count }, () => randomUUID())
      for (const [index, id] of ids.entries()) {
        await prisma.emailOutbox.create({
          data: {
            id,
            toEmail: `member-${index}@example.com`,
            subject: `Message ${index}`,
            body: 'Hello',
            // The column default rounds to the millisecond, so a new row can
            // be due slightly after "now" and be missed by the first drain.
            availableAt: past(),
            createdAt: new Date(Date.now() - 60_000 + index)
          }
        })
      }
      return ids
    }

    function recorder() {
      const sent: OutboundEmail[] = []
      const sender: EmailSender = {
        send: async message => {
          sent.push(message)
        }
      }
      return { sent, sender }
    }

    /** Sends the first `before` messages, then hangs inside the next one. */
    async function crashAfter(before: number) {
      const sent: OutboundEmail[] = []
      const stuck = deferred()
      const worker = new EmailOutboxWorker(prisma, {
        send: message => {
          if (sent.length === before) {
            stuck.resolve()
            return new Promise<void>(() => undefined)
          }
          sent.push(message)
          return Promise.resolve()
        }
      })
      void worker.drain()
      await stuck.promise
      return sent
    }

    it('delivers every message when the worker dies partway through a batch', async () => {
      const [, interrupted] = await queue(3)
      const before = await crashAfter(1)
      const { sent, sender } = recorder()
      const next = new EmailOutboxWorker(prisma, sender)

      // The message that was never reached is available at once. The one the
      // dead worker was sending stays with it until the lease ends.
      expect(await next.drain()).toBe(1)
      expect(await next.drain()).toBe(0)
      await prisma.emailOutbox.update({ where: { id: interrupted }, data: { availableAt: past() } })
      expect(await next.drain()).toBe(1)

      expect(before.map(message => message.to)).toEqual(['member-0@example.com'])
      expect(sent.map(message => message.to)).toEqual(['member-2@example.com', 'member-1@example.com'])
      // The provider sees the same key as the interrupted send, so if that
      // send did get through, the member still receives one email.
      expect(sent[1].idempotencyKey).toBe(`email-outbox/${interrupted}`)
      const rows = await prisma.emailOutbox.findMany()
      expect(rows.map(row => row.status)).toEqual(['DELIVERED', 'DELIVERED', 'DELIVERED'])
    })

    it('recovers rows stranded before leases existed', async () => {
      const ids = await queue(2)
      // What the previous worker left behind: claimed, with availableAt
      // still at the time the row was written.
      await prisma.emailOutbox.updateMany({
        where: { id: { in: ids } },
        data: { status: 'PROCESSING', availableAt: past() }
      })
      const { sent, sender } = recorder()
      expect(await new EmailOutboxWorker(prisma, sender).drain()).toBe(2)
      expect(sent).toHaveLength(2)
    })

    it('gives an abandoned message to only one of two competing workers', async () => {
      const [id] = await queue(1)
      await prisma.emailOutbox.update({ where: { id }, data: { status: 'PROCESSING', availableAt: past() } })
      const { sent, sender } = recorder()
      const counts = await Promise.all([
        new EmailOutboxWorker(prisma, sender).drain(),
        new EmailOutboxWorker(prisma, sender).drain()
      ])
      expect(counts[0] + counts[1]).toBe(1)
      expect(sent).toHaveLength(1)
    })

    it('stops retrying a message that keeps killing the worker', async () => {
      const [id] = await queue(1)
      for (let crash = 0; crash < 5; crash += 1) {
        await crashAfter(0)
        await prisma.emailOutbox.update({ where: { id }, data: { availableAt: past() } })
      }
      const { sent, sender } = recorder()
      expect(await new EmailOutboxWorker(prisma, sender).drain()).toBe(0)
      expect(sent).toHaveLength(0)
      expect(await prisma.emailOutbox.findUniqueOrThrow({ where: { id } })).toMatchObject({
        status: 'FAILED',
        attempts: 5,
        lastError: expect.stringContaining('Abandoned')
      })
    })

    it('ignores a late failure from a worker that lost its lease', async () => {
      const [id] = await queue(1)
      const started = deferred()
      const release = deferred()
      const slow = new EmailOutboxWorker(prisma, {
        send: async () => {
          started.resolve()
          await release.promise
          throw new Error('timed out')
        }
      })
      const slowDrain = slow.drain()
      await started.promise
      await prisma.emailOutbox.update({ where: { id }, data: { availableAt: past() } })
      const { sender } = recorder()
      expect(await new EmailOutboxWorker(prisma, sender).drain()).toBe(1)

      release.resolve()
      await slowDrain
      expect((await prisma.emailOutbox.findUniqueOrThrow({ where: { id } })).status).toBe('DELIVERED')
    })

    it('keeps draining when a row is deleted while it is being sent', async () => {
      // Account deletion removes a member's queued email.
      const [first] = await queue(2)
      const sent: string[] = []
      const worker = new EmailOutboxWorker(prisma, {
        send: async message => {
          if (sent.length === 0) await prisma.emailOutbox.delete({ where: { id: first } })
          sent.push(message.to)
        }
      })
      expect(await worker.drain()).toBe(2)
      expect(sent).toHaveLength(2)
    })
  })

  describe('notifications', () => {
    async function makeUser(label: string) {
      const user = await prisma.user.create({
        data: { email: `${label}-${randomUUID()}@example.com`, passwordHash: '$argon2id$stub' }
      })
      return user.id
    }

    async function queueOffer(requesterId: string, status = 'PENDING') {
      return prisma.domainEventOutbox.create({
        data: {
          type: DOMAIN_EVENTS.offerReceived,
          payload: { requestId: randomUUID(), requestTitle: 'Oak chair', requesterId },
          dedupeKey: `recovery:${randomUUID()}`,
          status,
          // Older than anything another suite left, so it is claimed first.
          createdAt: new Date(0),
          availableAt: past()
        }
      })
    }

    const quiet = { publishNotification: () => undefined } as unknown as MessagingGateway

    it('delivers an event stranded by a crash', async () => {
      const userId = await makeUser('stranded')
      const event = await queueOffer(userId, 'PROCESSING')
      const worker = new NotificationWorker(prisma, quiet)

      const total = await drainUntilDelivered(
        worker,
        () => prisma.notification.count({ where: { userId } }),
        count => count > 0
      )
      expect(total).toBe(1)
      expect((await prisma.domainEventOutbox.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('DELIVERED')
    })

    it('does not notify twice when the crash came after the notification was written', async () => {
      const userId = await makeUser('late-crash')
      const event = await queueOffer(userId)
      const written = deferred()
      // Dies after the notification commits and before the event is marked.
      const dying = new NotificationWorker(prisma, quiet)
      const notify = dying.notify.bind(dying)
      dying.notify = async intent => {
        await notify(intent)
        written.resolve()
        return new Promise<never>(() => undefined)
      }
      void dying.drain(1)
      await written.promise
      expect(await prisma.notification.count({ where: { userId } })).toBe(1)

      await prisma.domainEventOutbox.update({ where: { id: event.id }, data: { availableAt: past() } })
      expect(await new NotificationWorker(prisma, quiet).drain(1)).toBe(1)

      expect(await prisma.notification.count({ where: { userId } })).toBe(1)
      expect((await prisma.domainEventOutbox.findUniqueOrThrow({ where: { id: event.id } })).status).toBe('DELIVERED')
    })
  })
})

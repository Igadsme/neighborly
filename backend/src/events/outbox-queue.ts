/** A row that has been tried this many times is parked as FAILED. */
export const OUTBOX_MAX_ATTEMPTS = 5

/**
 * How long a claimed row belongs to the worker that claimed it.
 *
 * It must comfortably exceed the time one row takes to process, because a row
 * whose lease has run out is assumed to belong to a dead process and is handed
 * to the next worker. Rows are claimed one at a time, so this covers a single
 * send or a single event, never a whole batch.
 */
export const OUTBOX_LEASE_MS = 5 * 60_000

export interface OutboxRow {
  id: string
  status: string
  attempts: number
  availableAt: Date
}

/**
 * The part of a Prisma delegate the queue uses. `EmailOutbox` and
 * `DomainEventOutbox` share these columns, but Prisma generates unrelated
 * types for them, so the workers adapt their delegate to this shape.
 */
export interface OutboxTable<Row extends OutboxRow> {
  findDue(now: Date, limit: number): Promise<Row[]>
  updateMany(args: {
    where: { id: string; status: string; availableAt: Date }
    data: {
      status: string
      availableAt?: Date
      attempts?: number
      processedAt?: Date
      lastError?: string | null
    }
  }): Promise<{ count: number }>
}

/** The rows a worker may take: new or retried ones, and abandoned claims. */
export function dueOutboxRows(now: Date) {
  return { status: { in: ['PENDING', 'PROCESSING'] }, availableAt: { lte: now } }
}

/**
 * Drains durable outbox rows with at-least-once delivery.
 *
 * While a row is `PROCESSING`, `availableAt` holds the end of its lease. A
 * process that is killed mid-row leaves the row `PROCESSING`, and once the
 * lease ends the row is due again like any other. Without that, a crash
 * would strand it forever.
 *
 * Every write is conditional on the exact `status` and `availableAt` last
 * seen. That makes a claim exclusive between workers, and stops a worker that
 * outlived its lease from overwriting the result of the one that took over.
 *
 * An attempt is counted when the row is claimed rather than when it finishes,
 * so a row that kills the process every time still reaches the retry ceiling.
 */
export async function drainOutbox<Row extends OutboxRow>(options: {
  table: OutboxTable<Row>
  limit: number
  handle: (row: Row) => Promise<void>
  onFailure: (row: Row, attempts: number, error: unknown) => void
  /** Checked before each claim, so shutdown never takes on new work. */
  shouldStop?: () => boolean
}): Promise<number> {
  const { table, limit, handle, onFailure, shouldStop } = options
  let processed = 0

  for (const row of await table.findDue(new Date(), limit)) {
    if (shouldStop?.()) break
    const seen = { id: row.id, status: row.status, availableAt: row.availableAt }

    if (row.attempts >= OUTBOX_MAX_ATTEMPTS) {
      const error = new Error('Abandoned while processing on the final attempt')
      const parked = await table.updateMany({
        where: seen,
        data: { status: 'FAILED', lastError: String(error) }
      })
      if (parked.count === 1) onFailure(row, row.attempts, error)
      continue
    }

    const attempts = row.attempts + 1
    const leaseEnd = new Date(Date.now() + OUTBOX_LEASE_MS)
    const claim = await table.updateMany({
      where: seen,
      data: { status: 'PROCESSING', attempts, availableAt: leaseEnd }
    })
    if (claim.count !== 1) continue
    processed += 1

    const held = { id: row.id, status: 'PROCESSING', availableAt: leaseEnd }
    try {
      await handle(row)
    } catch (error) {
      // Exponential backoff, capped, so a poison row cannot spin.
      const backoffMinutes = Math.min(60, 2 ** Math.min(attempts, 6))
      await table.updateMany({
        where: held,
        data: {
          status: attempts >= OUTBOX_MAX_ATTEMPTS ? 'FAILED' : 'PENDING',
          availableAt: new Date(Date.now() + backoffMinutes * 60_000),
          lastError: String(error).slice(0, 500)
        }
      })
      onFailure(row, attempts, error)
      continue
    }

    // Outside the try: if this write fails the work is already done, so it
    // must not be recorded as a failed attempt. The lease covers it instead.
    const processedAt = new Date()
    await table.updateMany({
      where: held,
      data: { status: 'DELIVERED', processedAt, availableAt: processedAt, lastError: null }
    })
  }
  return processed
}

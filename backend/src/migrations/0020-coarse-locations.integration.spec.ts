import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from 'pg'

const DATABASE_URL = process.env.NEIGHBORLY_TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? ''
const migration = readFileSync(join(__dirname, '../../prisma/migrations/0020_coarse_locations/migration.sql'), 'utf8')

/** Runs the migration's own SQL on rows from before it, then rolls everything back. */
describe('migration 0020 rounds saved locations', () => {
  const client = new Client({ connectionString: DATABASE_URL.split('?')[0] })
  beforeAll(() => client.connect())
  afterAll(() => client.end())
  beforeEach(() => client.query('BEGIN'))
  afterEach(() => client.query('ROLLBACK'))

  const one = async (sql: string, values: unknown[] = []) => (await client.query(sql, values)).rows[0] as Record<string, unknown>

  async function person() {
    const id = randomUUID()
    await client.query(`INSERT INTO "User" (id, email, "passwordHash", "updatedAt") VALUES ($1, $2, 'x', now())`, [id, `${id}@example.com`])
    return id
  }

  it('drops the decimals that could point to a home, in posts and profiles', async () => {
    const id = await person()
    await client.query(
      `INSERT INTO "Profile" (id, "userId", "firstName", "lastName", latitude, longitude, "updatedAt") VALUES ($1, $1, 'A', 'B', 33.748995, -84.387982, now())`,
      [id]
    )
    await client.query(
      `INSERT INTO "ServiceListing" (id, "ownerId", title, "businessName", description, category, "startingPriceCents", location, availability, latitude, longitude, "updatedAt")
       VALUES ($1, $1, 't', 'b', 'd', 'Cleaning', 1, 'l', 'a', 33.748995, -84.387982, now())`,
      [id]
    )
    await client.query(migration)

    expect(await one('SELECT latitude::text, longitude::text FROM "Profile" WHERE id = $1', [id])).toEqual({
      latitude: '33.750000',
      longitude: '-84.390000'
    })
    // The search column follows the new values, so distance filters keep working.
    expect(
      await one('SELECT ST_Y(geog::geometry)::float8 AS lat, ST_X(geog::geometry)::float8 AS lng FROM "ServiceListing" WHERE id = $1', [id])
    ).toEqual({ lat: 33.75, lng: -84.39 })
  })

  it('leaves rows alone when they are already coarse or have no location', async () => {
    const [coarse, none] = [await person(), await person()]
    const insert = `INSERT INTO "Profile" (id, "userId", "firstName", "lastName", latitude, longitude, "updatedAt") VALUES ($1, $1, 'A', 'B', $2, $3, now())`
    await client.query(insert, [coarse, 33.75, -84.39])
    await client.query(insert, [none, null, null])
    const version = async () => (await client.query('SELECT id, ctid::text FROM "Profile" WHERE id = ANY($1::uuid[]) ORDER BY id', [[coarse, none]])).rows
    const before = await version()
    await client.query(migration)
    expect(await version()).toEqual(before)
  })
})

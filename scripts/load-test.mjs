#!/usr/bin/env node
/**
 * Load test: how the API answers when many neighbors use it at once and the
 * tables are far larger than a private beta needs.
 *
 * It fills a throwaway database, then runs three stages against an API that is
 * already running on it:
 *   1. every busy read once at a time, to find slow queries
 *   2. members browsing, each with a pause between clicks and a live connection
 *   3. the same traffic with no pauses, to see what gives first
 *
 *   node scripts/load-test.mjs seed     # DATABASE_URL must name a database ending in _load
 *   node scripts/load-test.mjs run      # API_URL, default http://127.0.0.1:3001/api/v1
 *
 * Start the API with raised limits, because everybody here shares one address:
 *   RATE_LIMIT_AUTH_LOGIN=1000 RATE_LIMIT_MESSAGING=100000 RATE_LIMIT_SAVES=100000 RATE_LIMIT_COMMUNITY=100000
 *
 * `run` exits with 1 when a request fails or stages 1 or 2 miss their limits.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'

const PASSWORD = 'neighborly-load-test'
const API = process.env.API_URL ?? 'http://127.0.0.1:3001/api/v1'
const MEMBERS = 2 * Math.ceil(Number(process.env.LOAD_MEMBERS ?? 100) / 2)
const SECONDS = Number(process.env.LOAD_SECONDS ?? 25)
const LIMIT_ALONE_MS = Number(process.env.LOAD_LIMIT_ALONE_MS ?? 250)
const LIMIT_P95_MS = Number(process.env.LOAD_LIMIT_P95_MS ?? 500)

const backend = createRequire(new URL('../backend/package.json', import.meta.url))
const root = createRequire(import.meta.url)
/** The id seed.sql gives the row with this name. */
const id = name => createHash('md5').update(name).digest('hex').replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12})$/, '$1-$2-4$3-8$4-$5')
const pick = rows => rows[Math.floor(Math.random() * rows.length)]
const upTo = max => 1 + Math.floor(Math.random() * max)
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

async function seed() {
  const name = new URL(process.env.DATABASE_URL ?? 'postgresql://none/none').pathname.slice(1)
  if (!name.endsWith('_load')) throw new Error(`Refusing to fill "${name}". Point DATABASE_URL at an empty database whose name ends in _load.`)
  const { PrismaClient } = backend('@prisma/client')
  const prisma = new PrismaClient()
  try {
    if (await prisma.user.count({ where: { email: 'load-1@example.test' } })) return console.log(`${name} is already filled.`)
    const hash = await backend('argon2').hash(PASSWORD)
    const sql = readFileSync(new URL('./load/seed.sql', import.meta.url), 'utf8').replace(/^--.*$/gm, '').replaceAll('__PASSWORD_HASH__', hash)
    await prisma.$transaction(
      async tx => {
        for (const statement of sql.split(/;\s*\n/)) if (statement.trim()) await tx.$executeRawUnsafe(statement)
      },
      { timeout: 600_000 },
    )
    await prisma.$executeRawUnsafe('ANALYZE')
    console.log(`Filled ${name}.`)
  } finally {
    await prisma.$disconnect()
  }
}

const samples = new Map()
const failures = new Map()
let recording = 'alone'

async function call(token, label, path, { method = 'GET', body } = {}) {
  const started = performance.now()
  let status = 0
  let payload = null
  let bytes = 0
  try {
    const response = await fetch(`${API}${path}`, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    })
    status = response.status
    const text = await response.text()
    bytes = text.length
    payload = text ? JSON.parse(text) : null
  } catch (cause) {
    payload = String(cause)
  }
  const key = `${recording}|${label}`
  if (!samples.has(key)) samples.set(key, [])
  samples.get(key).push({ ms: performance.now() - started, bytes })
  if (status < 200 || status > 299) {
    const why = `${label}: ${status} ${JSON.stringify(payload)?.slice(0, 160)}`
    failures.set(why, (failures.get(why) ?? 0) + 1)
  }
  return payload
}

/** What people look at. `weight` is how often, next to the others. */
const READS = [
  [8, 'home listings', () => '/listings?limit=12'],
  [8, 'search by word', () => `/listings?query=${pick(['chair', 'bike', 'lamp', 'vintage guitar', 'zzzz'])}&limit=24`],
  [6, 'nearby by distance', () => '/listings?latitude=33.75&longitude=-84.39&radiusMiles=5&sort=distance&limit=24'],
  [2, 'listings by rated sellers', () => '/listings?minSellerRating=4&limit=24'],
  [2, 'listings, a deep page', () => '/listings?limit=24&offset=5000'],
  [10, 'one listing', () => `/listings/${id(`listing${upTo(3000) * 10}`)}`],
  [2, 'my listings', () => '/listings/mine'],
  [3, 'favorites', () => '/listings/favorites'],
  [4, 'requests', () => '/requests?limit=20'],
  [2, 'requests nearby', () => '/requests?latitude=33.75&longitude=-84.39&radiusMiles=5&limit=20'],
  [2, 'my requests', () => '/requests/mine'],
  [6, 'conversations', () => '/conversations'],
  [8, 'unread messages', () => '/conversations/unread'],
  [8, 'unread notifications', () => '/notifications/unread-count'],
  [4, 'notifications', () => '/notifications'],
  [5, 'community posts', () => '/community/posts?limit=20'],
  [3, 'comments on a post', () => `/community/posts/${id(`post${upTo(5)}`)}/comments`],
  [3, 'community summary', () => '/community/summary'],
  [3, 'events', () => '/community/events'],
  [1, 'lost and found', () => '/community/lost-found'],
  [1, 'giveaways', () => '/community/giveaways'],
  [3, 'missions', () => '/missions'],
  [2, 'my contributions', () => '/missions/contributions'],
  [3, 'housing', () => '/housing'],
  [3, 'jobs', () => '/jobs'],
  [3, 'services', () => '/services'],
  [3, 'borrow items', () => '/borrow/items'],
  [2, 'my borrowing', () => '/borrow/requests'],
  [3, 'my exchanges', () => '/transactions'],
  [2, 'my passport', () => '/passport/me'],
  [3, 'a passport', () => `/passport/members/${id(`user${upTo(5000)}`)}`],
  [2, 'reviews I can write', () => '/reviews/reviewable'],
  [1, 'suggested neighbors', () => '/users/me/suggested-neighbors'],
  [4, 'my account', () => '/users/me'],
]
const WRITES = [
  [2, 'save a listing', () => [`/listings/${id(`listing${upTo(3000) * 10}`)}/favorite`]],
  [2, 'comment', () => [`/community/posts/${id(`post${10 + upTo(5000)}`)}/comments`, { body: 'Sounds good to me.' }]],
]

const bag = [...READS.map(row => [row, 'GET']), ...WRITES.map(row => [row, 'POST'])].flatMap(entry => Array(entry[0][0]).fill(entry))

async function act(member) {
  if (Math.random() < 0.03) {
    return call(member.token, 'send a message', `/conversations/${member.chat}/messages`, { method: 'POST', body: { body: 'On my way.' } })
  }
  const [[, label, make], method] = pick(bag)
  if (method === 'GET') return call(member.token, label, make())
  const [path, body] = make()
  return call(member.token, label, path, { method, body })
}

const at = (rows, share) => rows[Math.min(rows.length - 1, Math.floor(rows.length * share))] ?? 0

function report(stage, seconds) {
  const rows = [...samples].filter(([key]) => key.startsWith(`${stage}|`)).map(([key, taken]) => {
    const ms = taken.map(sample => sample.ms).sort((a, b) => a - b)
    return { label: key.split('|')[1], n: ms.length, p50: at(ms, 0.5), p95: at(ms, 0.95), max: ms.at(-1), kb: Math.max(...taken.map(sample => sample.bytes)) / 1024 }
  })
  rows.sort((a, b) => b.p95 - a.p95)
  console.log(`\n${stage}\n${'route'.padEnd(28)}${['calls', 'p50 ms', 'p95 ms', 'max ms', 'max KB'].map(name => name.padStart(9)).join('')}`)
  for (const row of rows) console.log(row.label.padEnd(28) + [row.n, row.p50, row.p95, row.max, row.kb].map(value => String(Math.round(value)).padStart(9)).join(''))
  const all = [...samples].filter(([key]) => key.startsWith(`${stage}|`)).flatMap(([, taken]) => taken.map(sample => sample.ms)).sort((a, b) => a - b)
  if (seconds) console.log(`all: ${all.length} calls, ${Math.round(all.length / seconds)} a second, p50 ${Math.round(at(all, 0.5))} ms, p95 ${Math.round(at(all, 0.95))} ms, p99 ${Math.round(at(all, 0.99))} ms`)
  return { rows, p95: at(all, 0.95) }
}

async function run() {
  const members = []
  recording = 'signing in'
  // Ten at a time: password checks are slow on purpose.
  for (let first = 1; first <= MEMBERS; first += 10) {
    const group = Array.from({ length: Math.min(10, MEMBERS - first + 1) }, (_, offset) => first + offset)
    members.push(
      ...(await Promise.all(
        group.map(async number => {
          const session = await call(null, 'sign in', '/auth/login', { method: 'POST', body: { email: `load-${number}@example.test`, password: PASSWORD } })
          if (!session?.accessToken) throw new Error(`Tester ${number} could not sign in: ${JSON.stringify(session)}`)
          return { token: session.accessToken, number }
        }),
      )),
    )
  }
  const missed = []

  // Members talk in pairs, so everyone who gets a message is connected to hear it.
  for (let first = 0; first + 1 < members.length; first += 2) {
    const pair = members.slice(first, first + 2)
    const chat = await call(pair[0].token, 'start a chat', '/conversations', { method: 'POST', body: { participantId: id(`user${pair[1].number}`), body: 'Hello!' } })
    for (const member of pair) member.chat = chat.conversation?.id ?? chat.id
  }

  // The busiest member, alone, so a slow answer is the query and not the queue.
  // The first call of each is left out, because it also opens connections.
  recording = 'alone'
  for (const [, label, path] of READS) {
    recording = 'warming up'
    await call(members[0].token, label, path())
    recording = 'alone'
    for (let turn = 0; turn < 5; turn++) await call(members[0].token, label, path())
  }
  recording = 'alone'
  for (const row of report('alone').rows) if (row.p50 > LIMIT_ALONE_MS) missed.push(`${row.label} takes ${Math.round(row.p50)} ms with nobody else around (limit ${LIMIT_ALONE_MS})`)

  const { io } = root('socket.io-client')
  let live = 0
  let heard = 0
  const sockets = members.map(member => {
    const socket = io(`${new URL(API).origin}/realtime`, { auth: { token: member.token }, transports: ['websocket'], forceNew: true })
    socket.on('connect', () => {
      live++
      socket.emit('conversation.join', { conversationId: member.chat })
    })
    // The sender hears an echo of every message, which proves nothing.
    socket.on('message.created', message => {
      if (message.senderId !== id(`user${member.number}`)) heard++
    })
    return socket
  })
  await wait(2000)
  if (live !== members.length) missed.push(`only ${live} of ${members.length} live connections opened`)

  for (const [stage, pause] of [['browsing', 1000], ['no pauses', 0]]) {
    recording = stage
    const started = performance.now()
    const until = started + SECONDS * 1000
    await Promise.all(
      members.map(async member => {
        await wait(Math.random() * pause)
        while (performance.now() < until) {
          await act(member)
          await wait(pause * (0.5 + Math.random()))
        }
      }),
    )
    const { p95 } = report(stage, (performance.now() - started) / 1000)
    if (pause && p95 > LIMIT_P95_MS) missed.push(`p95 while browsing is ${Math.round(p95)} ms (limit ${LIMIT_P95_MS})`)
  }
  await wait(1000)
  const sent = ['browsing', 'no pauses'].reduce((total, stage) => total + (samples.get(`${stage}|send a message`)?.length ?? 0), 0)
  console.log(`\nlive connections: ${live}, messages sent: ${sent}, heard live by the other person: ${heard}`)
  if (heard !== sent) missed.push(`only ${heard} of ${sent} messages reached the other person live`)
  for (const socket of sockets) socket.close()

  for (const [why, count] of failures) missed.push(`${count} x ${why}`)
  console.log(missed.length ? `\nFAIL\n- ${missed.join('\n- ')}` : '\nPASS')
  process.exitCode = missed.length ? 1 : 0
}

const command = { seed, run }[process.argv[2]]
if (!command) {
  console.error('Usage: node scripts/load-test.mjs seed|run')
  process.exit(2)
}
await command()

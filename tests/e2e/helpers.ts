import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { expect, type APIRequestContext, type Browser, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

export const PASSWORD = 'Neighborly-e2e-2026'
export const PHONE = { width: 390, height: 844 }

/** One per spec file, so accounts and posts never collide with an earlier run. */
export const newStamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`

export async function openAs(browser: Browser, viewport?: { width: number; height: number }) {
  const context = await browser.newContext(viewport ? { viewport } : {})
  const page = await context.newPage()
  const crashes: string[] = []
  page.on('pageerror', error => crashes.push(String(error)))
  return { page, crashes, close: () => context.close() }
}

/** `datetime-local` takes the viewer's own wall-clock time. */
export function localTime(hoursFromNow: number) {
  const date = new Date(Date.now() + hoursFromNow * 3_600_000)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

export const tomorrow = () => localTime(24)

export async function expectNoSeriousA11yIssues(page: Page, selector: string) {
  // Text that is still fading in has less contrast than it ends up with.
  await page.locator(selector).evaluate(element =>
    Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished)),
  )
  const { violations } = await new AxeBuilder({ page }).include(selector).analyze()
  expect(
    violations
      .filter(row => row.impact === 'critical' || row.impact === 'serious')
      .map(row => `${row.id}: ${row.nodes.map(node => node.html).join(' | ')}`),
  ).toEqual([])
}

export interface Member {
  id: string
  email: string
  token: string
  name: string
  get: <T = any>(path: string) => Promise<T>
  post: <T = any>(path: string, data?: object) => Promise<T>
  patch: <T = any>(path: string, data?: object) => Promise<T>
}

/**
 * A real account made through the API. `two-neighbors.spec.ts` proves the
 * sign-up screens; the other journeys only need somebody to be signed in.
 */
export async function member(
  request: APIRequestContext,
  stamp: string,
  name: string,
  neighborhood?: string,
): Promise<Member> {
  const email = `${name.toLowerCase()}-${stamp}@example.com`
  const registered = await request.post('/api/v1/auth/register', {
    data: {
      email,
      password: PASSWORD,
      firstName: name,
      lastName: 'Tester',
    },
  })
  expect(registered.ok(), await registered.text()).toBe(true)
  // The same link the person would click. Posting is refused without it.
  const code = new URL(await confirmationLink(email)).searchParams.get('verify')
  const confirmed = await request.post('/api/v1/auth/verify-email', { data: { token: code } })
  expect(confirmed.ok(), await confirmed.text()).toBe(true)
  const { accessToken: token } = (await registered.json()) as { accessToken: string }

  const send = async (method: string, path: string, data?: object) => {
    const response = await request.fetch(`/api/v1${path}`, {
      method,
      data,
      headers: { authorization: `Bearer ${token}` },
    })
    const text = await response.text()
    expect(response.ok(), `${method} ${path}: ${text}`).toBe(true)
    return text ? JSON.parse(text) : undefined
  }
  const account: Omit<Member, 'id'> = {
    email,
    token,
    name,
    get: path => send('GET', path),
    post: (path, data) => send('POST', path, data),
    patch: (path, data) => send('PATCH', path, data),
  }
  const me = await account.get<{ id: string }>('/users/me')
  if (neighborhood) await account.patch('/users/me/profile', { neighborhood, city: 'Atlanta' })
  return { ...account, id: me.id }
}

/** A browser signed in as that member. */
export async function browse(browser: Browser, who: Member, path: string, viewport?: typeof PHONE) {
  const session = await openAs(browser, viewport)
  // Signing in puts the refresh cookie in this browser. The app gets its own
  // token from that, exactly as it does after a reload.
  const login = await session.page.context().request.post('/api/v1/auth/login', { data: { email: who.email, password: PASSWORD } })
  expect(login.ok(), await login.text()).toBe(true)
  await session.page.addInitScript(id => window.localStorage.setItem('neighborly.signed_in', id), who.id)
  await session.page.goto(path)
  return session
}

interface Database {
  staffRoleAssignment: { create: (args: object) => Promise<unknown> }
  emailOutbox: { findFirstOrThrow: (args: object) => Promise<{ body: string }> }
  $disconnect: () => Promise<void>
}

async function withDatabase<T>(work: (prisma: Database) => Promise<T>): Promise<T> {
  const load = createRequire(fileURLToPath(new URL('../../backend/package.json', import.meta.url)))
  const { PrismaClient } = load('@prisma/client') as { PrismaClient: new () => Database }
  const prisma = new PrismaClient()
  try {
    return await work(prisma)
  } finally {
    await prisma.$disconnect()
  }
}

/**
 * Nothing in the product can make someone staff, on purpose: operators do it
 * in the database. So the tests do too.
 */
export const makeStaff = (who: Member) =>
  withDatabase(prisma => prisma.staffRoleAssignment.create({ data: { userId: who.id, role: 'MODERATOR' } }))

/** The link in the newest email to this address. The outbox is the inbox here: no mail leaves the machine. */
export async function confirmationLink(email: string) {
  const mail = await withDatabase(prisma =>
    // Notification emails share the outbox, so pick the newest one with a confirmation link.
    prisma.emailOutbox.findFirstOrThrow({
      where: { toEmail: email, body: { contains: 'verify=' } },
      orderBy: { createdAt: 'desc' },
    }),
  )
  const link = /https?:\/\/\S+verify=\S+/.exec(mail.body)?.[0]
  if (!link) throw new Error('The confirmation email has no link')
  return link
}

export async function firstCategoryId(who: Member) {
  return (await who.get<Array<{ id: string }>>('/categories'))[0].id
}

/** The innermost list item that mentions this text. */
export const itemWith = (scope: Page | Locator, text: string) =>
  scope.getByRole('listitem').filter({ hasText: text }).last()

export async function closeAll(...sessions: Array<Awaited<ReturnType<typeof openAs>>>) {
  for (const session of sessions) {
    expect(session.crashes).toEqual([])
    await session.close()
  }
}

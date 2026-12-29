import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { browse, firstCategoryId, makeStaff, member, newStamp, openAs, PHONE, type Member } from './helpers'

/**
 * Every screen a signed-in person can open, on a desktop and on a phone, with
 * real rows in it, checked by axe against WCAG 2.2 A and AA plus its best
 * practices. Nothing is excluded and no impact level is ignored.
 *
 * It cannot judge whether the words make sense when read aloud. That is what
 * the manual VoiceOver checklist is for.
 */

// Dozens of screens per test, and a hosted runner is slower than a laptop.
test.describe.configure({ timeout: 300_000 })

const stamp = newStamp()
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

interface Screens {
  signedOut: string[]
  owner: string[]
  staff: string[]
  /** What opens on top of a screen, and what shows once it is open. */
  layers: Layer[]
}

interface Layer {
  path: string
  as: 'owner' | 'other'
  open: (page: Page) => Promise<void>
  dialog?: boolean
  desktopOnly?: boolean
  /** A menu covers part of the page, which axe reads as buttons too small to press. */
  only?: string
}

let owner: Member
let other: Member
let staff: Member
let screens: Screens

const press = (name: string, inDialog = false) => async (page: Page) => {
  const scope = inDialog ? page.getByRole('dialog') : page.locator('body')
  await scope.getByRole('button', { name: new RegExp(name, 'i') }).filter({ visible: true }).first().click()
}

test.beforeAll(async ({ request }) => {
  owner = await member(request, stamp, 'Olive', 'Grant Park')
  other = await member(request, stamp, 'Omar', 'Decatur')
  staff = await member(request, stamp, 'Sasha')
  await makeStaff(staff)
  // Rows for the beta invite screen: one in use and one already revoked.
  await staff.post('/staff/invites', { label: `Grant Park neighbors ${stamp}`, maxUses: 10, expiresInDays: 30 })
  const revoked = await staff.post('/staff/invites', { label: `Old flyer ${stamp}`, maxUses: 1, expiresInDays: 7 })
  await staff.post(`/staff/invites/${revoked.id}/revoke`)
  const categoryId = await firstCategoryId(owner)

  const listing = await owner.post('/listings', {
    categoryId, title: `Oak chair ${stamp}`, description: 'A solid chair with one small scratch.', priceCents: 4000, condition: 'good', neighborhood: 'Grant Park', city: 'Atlanta',
  })
  // Many pins near one spot, which used to cover each other on the map.
  for (let extra = 1; extra <= 8; extra++) {
    await other.post('/listings', {
      categoryId, title: `Shelf ${extra} ${stamp}`, description: 'One of several matching shelves.', priceCents: 1_450_000, condition: 'good', neighborhood: 'Buckhead', city: 'Atlanta',
    })
  }
  await other.post(`/listings/${listing.id}/offers`, { amountCents: 3500, message: 'Would you take 35?' })
  await owner.post(`/listings/${listing.id}/favorite`)
  await owner.post('/listings/saved-searches', { query: 'chair' })
  const need = await owner.post('/requests', {
    categoryId, title: `Ladder wanted ${stamp}`, description: 'Need a ladder for one weekend.', mode: 'BUY', budgetCents: 5000, publish: true,
  })
  const offer = await other.post(`/requests/${need.id}/offers`, { amountCents: 4000, message: 'I have one.' })
  await owner.post(`/requests/${need.id}/offers/${offer.id}/accept`, { expectedAmountCents: 4000 })
  const open = await owner.post('/requests', {
    categoryId, title: `Bike pump wanted ${stamp}`, description: 'Any pump that fits a road bike.', mode: 'BORROW', publish: true,
  })
  await other.post(`/requests/${open.id}/offers`, { amountCents: 500, message: 'Mine works well.' })
  const chat = await other.post('/conversations', { participantId: owner.id, body: 'Is the chair still there?', listingId: listing.id })

  const item = await owner.post('/borrow/items', {
    categoryId, title: `Drill ${stamp}`, description: 'A cordless drill with two batteries.', usageInstructions: 'Charge it before use.', minNoticeHours: 0, publish: true,
  })
  const borrowing = await other.post(`/borrow/items/${item.id}/requests`, { startAt: inDays(2), endAt: inDays(4), message: 'For a shelf.' })
  await owner.post(`/borrow/requests/${borrowing.id}/approve`, {})
  const dispute = await other.post(`/borrow/requests/${borrowing.id}/disputes`, { reason: 'OTHER', summary: 'The pickup place was changed twice.' })

  const mission = await owner.post('/missions', {
    title: `Park cleanup ${stamp}`, description: 'Pick up litter around the pond together.', category: 'CLEANUP', capacity: 5, startAt: inDays(3), endAt: inDays(4), publishNow: true, meetingPoint: 'North gate',
  })
  await other.post(`/missions/${mission.id}/join`)
  await other.post(`/missions/${mission.id}/report`, { reportReason: 'OTHER', details: 'Testing the queue.' })

  const home = await owner.post('/housing', {
    title: `Garden flat ${stamp}`, description: 'A bright flat next to the park.', type: 'Apartment', listingType: 'rent', priceCents: 150000, beds: 1, baths: 1, neighborhood: 'Grant Park',
  })
  const job = await owner.post('/jobs', {
    title: `Dog walker ${stamp}`, company: 'Olive', description: 'Walk two friendly dogs at noon.', type: 'Part-time', level: 'Entry', salary: '$20/hr', location: 'Grant Park', remote: 'On-site',
  })
  await other.post(`/jobs/${job.id}/apply`, { message: 'I love dogs.' })
  const service = await owner.post('/services', {
    title: `Window cleaning ${stamp}`, businessName: 'Olive Co', description: 'Inside and outside, up to two floors.', category: 'Cleaning', startingPriceCents: 6000, location: 'Grant Park', availability: 'Weekdays',
  })
  await other.post(`/services/${service.id}/quotes`, { notes: 'Six windows.' })
  const post = await owner.post('/community/posts', { type: 'discussion', title: `Street trees ${stamp}`, body: 'Who can help water them?', neighborhood: 'Grant Park' })
  await other.post(`/community/posts/${post.id}/comments`, { body: 'I can on Tuesdays.' })
  await owner.post('/community/events', { title: `Block party ${stamp}`, neighborhood: 'Grant Park', dateLabel: 'Sat', timeLabel: '4 PM', startsAt: inDays(6) })
  await owner.post('/community/lost-found', { type: 'lost', item: `Blue scarf ${stamp}`, neighborhood: 'Grant Park' })
  await owner.post('/community/giveaways', { item: `Plant pots ${stamp}`, neighborhood: 'Grant Park' })
  await other.post('/safety/reports', { targetType: 'LISTING', targetId: listing.id, reason: 'OTHER', details: 'Testing the queue.' })

  screens = {
    signedOut: [
      '/', '/onboarding', '/forgot-password', '/reset-password', '/verify-email', '/no-such-page',
      // The draft legal pages, and the unsubscribe page with and without a full link.
      '/terms', '/privacy', '/unsubscribe', '/unsubscribe?u=someone&t=not-a-real-token',
    ],
    owner: [
      '/home', '/explore', '/explore?query=chair', '/categories', '/map', '/create', '/listings/new', `/listings/${listing.id}`, '/my-listings',
      '/messages', `/messages/${chat.conversation?.id ?? chat.id}`, '/saved', '/saved-searches', '/profile', `/profile/${other.id}`, '/dashboard',
      '/housing', '/services', '/services/quotes', '/jobs', '/jobs/applicants', '/community',
      '/requests', '/requests/mine', '/requests/new', `/requests/${open.id}`, `/requests/${open.id}/edit`, `/requests/${need.id}`,
      '/borrow', '/borrow/new', '/borrow/mine', '/borrow/disputes', `/borrow/items/${item.id}`, `/borrow/items/${item.id}/edit`,
      `/borrow/requests/${borrowing.id}`, `/borrow/disputes/${dispute.id}`,
      '/missions', '/missions/new', '/missions/contributions', `/missions/${mission.id}`, `/missions/${mission.id}/manage`, `/missions/${mission.id}/edit`,
      '/notifications', '/notifications/preferences', '/account', '/passport/me', '/passport/settings', '/passport/edit', '/passport/privacy', `/passport/${other.id}`,
    ],
    staff: ['/moderation', '/reports', '/staff', '/staff/exchanges', '/staff/invites', `/borrow/disputes/${dispute.id}`],
    layers: [
      { path: `/listings/${listing.id}`, as: 'other', dialog: true, open: press('Report') },
      { path: `/listings/${listing.id}`, as: 'other', dialog: true, open: press('Message seller') },
      { path: `/listings/${listing.id}`, as: 'other', dialog: true, open: press('Make (an )?offer') },
      { path: `/profile/${owner.id}`, as: 'other', dialog: true, open: press('Report') },
      { path: `/housing?open=${home.id}`, as: 'other', dialog: true, open: async () => {} },
      { path: `/services?open=${service.id}`, as: 'other', dialog: true, open: async () => {} },
      { path: `/services?open=${service.id}`, as: 'other', dialog: true, open: press('Request quote', true) },
      { path: '/services', as: 'other', dialog: true, open: press('Become a provider') },
      { path: `/jobs?open=${job.id}`, as: 'other', open: async () => {} },
      { path: '/community', as: 'owner', dialog: true, open: page => page.getByRole('main').getByRole('button', { name: 'Post', exact: true }).click() },
      { path: '/community?tab=events', as: 'owner', dialog: true, open: press('Create event') },
      { path: '/community?tab=lost_found', as: 'owner', dialog: true, open: press('Post lost/found') },
      { path: '/community?tab=giveaways', as: 'owner', dialog: true, open: press('Give something') },
      { path: `/community?open=${post.id}`, as: 'owner', dialog: true, open: press('Edit') },
      { path: '/home', as: 'owner', only: 'header', open: press('Account menu') },
      // On phones the bell goes to the /notifications screen instead of opening a panel.
      { path: '/home', as: 'owner', only: 'header', desktopOnly: true, open: press('^Notifications') },
    ],
  }
})

/** Waits until nothing is loading or fading in, because a spinner always passes. */
async function settle(page: Page) {
  await page.waitForLoadState('networkidle')
  await expect(page.getByText(/^Loading(?!\/)/)).toHaveCount(0)
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map(animation => animation.finished.catch(() => undefined)),
    ),
  )
}

async function problems(page: Page, where: string, only?: string) {
  const axe = new AxeBuilder({ page }).withTags(TAGS)
  const { violations } = await (only ? axe.include(only) : axe).analyze()
  return violations.flatMap(row => row.nodes.map(node => `${where} [${row.impact}] ${row.id}: ${node.html.slice(0, 200)} — ${node.failureSummary?.split('\n').slice(1).join(' ').trim().slice(0, 220)}`))
}

/** Anything that looks clickable has to be, or hold, something a keyboard can reach. */
async function mouseOnly(page: Page, where: string) {
  const found = await page.evaluate(() => {
    const control = 'a[href], button, input, select, textarea, label, summary, [role="button"], [tabindex="0"]'
    return [...document.querySelectorAll<HTMLElement>('body *')]
      .filter(element => {
        if (getComputedStyle(element).cursor !== 'pointer' || element.getClientRects().length === 0) return false
        // Children inherit the cursor, so only the outermost element of each block counts.
        if (element.parentElement && getComputedStyle(element.parentElement).cursor === 'pointer') return false
        // A switch is drawn next to its real checkbox.
        if (element.previousElementSibling?.matches('input[type="checkbox"]')) return false
        return !element.closest(control) && !element.querySelector(control)
      })
      .map(element => element.outerHTML.slice(0, 200))
  })
  return found.map(html => `${where} [keyboard] no way to reach this without a mouse: ${html}`)
}

async function check(browser: Browser, who: Member | null, paths: string[], viewport?: typeof PHONE) {
  const session = who ? await browse(browser, who, '/home', viewport) : await openAs(browser, viewport)
  const found: string[] = []
  for (const path of paths) {
    await session.page.goto(path)
    await settle(session.page)
    // A signed-in screen that bounced somewhere else would be checked under the wrong name.
    expect(new URL(session.page.url()).pathname).toBe(path.split('?')[0])
    found.push(...(await problems(session.page, path)), ...(await mouseOnly(session.page, path)))
  }
  expect(session.crashes).toEqual([])
  await session.close()
  return found
}

/** A dialog takes focus, keeps it, closes on Escape and gives focus back. */
async function keyboardTrap(page: Page, where: string) {
  const dialog = page.getByRole('dialog')
  const inside = () => dialog.evaluate(element => element.contains(document.activeElement))
  const found: string[] = []
  if (!(await inside())) found.push(`${where} [keyboard] opening it leaves focus on the page behind`)
  const stops = await dialog.locator('a[href], button, input, select, textarea').count()
  for (let press = 0; press <= stops; press++) {
    await page.keyboard.press('Tab')
    if (!(await inside())) {
      found.push(`${where} [keyboard] Tab leaves the dialog`)
      break
    }
  }
  await page.keyboard.press('Escape')
  if (await dialog.count()) found.push(`${where} [keyboard] Escape does not close it`)
  return found
}

async function checkLayers(browser: Browser, as: Layer['as'], viewport?: typeof PHONE) {
  const session = await browse(browser, as === 'owner' ? owner : other, '/home', viewport)
  const found: string[] = []
  for (const [index, layer] of screens.layers.filter(row => row.as === as && !(viewport && row.desktopOnly)).entries()) {
    const where = `${layer.path} (layer ${index + 1})`
    await test.step(where, async () => {
      await session.page.goto(layer.path)
      await settle(session.page)
      await layer.open(session.page)
      if (layer.dialog) await expect(session.page.getByRole('dialog')).toHaveCount(1)
      await settle(session.page)
      found.push(...(await problems(session.page, where, layer.only)), ...(await mouseOnly(session.page, where)))
      if (layer.dialog) found.push(...(await keyboardTrap(session.page, where)))
    })
  }
  expect(session.crashes).toEqual([])
  await session.close()
  return found
}

/** Presses every tab, filter and toggle button that a screen marks as such. */
async function checkTabs(browser: Browser, paths: string[]) {
  const session = await browse(browser, owner, '/home')
  const found: string[] = []
  for (const path of paths) {
    await session.page.goto(path)
    await settle(session.page)
    const tabs = session.page.locator('main, body').first().locator('[role="tab"], button[aria-pressed], button[aria-current]').filter({ visible: true })
    const names = await tabs.evaluateAll(rows => rows.map(row => (row.getAttribute('aria-label') ?? row.textContent ?? '').trim()).filter(name => name && !/save|like|photo/i.test(name)))
    for (const name of names) {
      const tab = tabs.filter({ hasText: name }).first()
      if (!(await tab.count())) continue
      await tab.click()
      await settle(session.page)
      found.push(...(await problems(session.page, `${path} (${name})`)))
    }
  }
  expect(session.crashes).toEqual([])
  await session.close()
  return found
}

for (const [size, viewport] of [['desktop', undefined], ['phone', PHONE]] as const) {
  test.describe(`on a ${size}`, () => {
    test('signed-out screens', async ({ browser }) => {
      expect(await check(browser, null, screens.signedOut, viewport)).toEqual([])
    })
    // Two halves, so one slow screen cannot use up the time of all the others.
    for (const half of [0, 1]) {
      test(`member screens, part ${half + 1}`, async ({ browser }) => {
        const paths = screens.owner.filter((_, index) => index % 2 === half)
        expect(await check(browser, owner, paths, viewport)).toEqual([])
      })
    }
    for (const as of ['owner', 'other'] as const) {
      test(`dialogs and menus, as the ${as === 'owner' ? 'owner' : 'other person'}`, async ({ browser }) => {
        expect(await checkLayers(browser, as, viewport)).toEqual([])
      })
    }
    test('staff screens', async ({ browser }) => {
      expect(await check(browser, staff, screens.staff, viewport)).toEqual([])
    })
  })
}

test('every tab of the screens that have them', async ({ browser }) => {
  expect(await checkTabs(browser, ['/account', '/dashboard', '/community', '/passport/settings', '/profile', '/saved', '/borrow/mine'])).toEqual([])
})

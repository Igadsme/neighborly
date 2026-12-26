import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

/**
 * Two people, two browsers, one exchange, with nothing stubbed.
 *
 * Every step goes through the screens a real person uses. That is the point:
 * the API-only journey passed for months while a neighbor could not open a
 * request and nobody could finish an exchange in the app.
 */

const PASSWORD = 'Neighborly-e2e-2026'
const PHONE = { width: 390, height: 844 }
const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`

async function openAs(browser: Browser, viewport?: { width: number; height: number }) {
  const context = await browser.newContext(viewport ? { viewport } : {})
  const page = await context.newPage()
  const crashes: string[] = []
  page.on('pageerror', error => crashes.push(String(error)))
  return { page, crashes, close: () => context.close() }
}

async function signUp(page: Page, first: string, last: string) {
  await page.goto('/onboarding')
  await page.getByRole('button', { name: 'Continue with email' }).click()
  await page.getByPlaceholder('you@example.com').fill(`${first.toLowerCase()}-${stamp}@example.com`)
  await page.getByPlaceholder('Create a strong password').fill(PASSWORD)
  await page.getByPlaceholder('Your name').fill(`${first} ${last}`)
  await page.getByRole('button', { name: /^Continue/ }).click()
  await expect(page.getByRole('heading', { name: 'Where do you live?' })).toBeVisible()
  await page.getByRole('button', { name: 'Grant Park' }).click()
  await page.getByRole('button', { name: /^Continue/ }).click()
  await page.getByRole('button', { name: /^Continue/ }).click()
  await page.getByRole('button', { name: /^Finish setup/ }).click()
  await page.getByRole('button', { name: /^Go to my feed/ }).click()
  await expect(page).toHaveURL(/\/home$/)
}

/** `datetime-local` takes the viewer's own wall-clock time. */
function tomorrow() {
  const date = new Date(Date.now() + 86_400_000)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

async function expectNoSeriousA11yIssues(page: Page, selector: string) {
  const { violations } = await new AxeBuilder({ page }).include(selector).analyze()
  expect(
    violations
      .filter(row => row.impact === 'critical' || row.impact === 'serious')
      .map(row => `${row.id}: ${row.nodes.map(node => node.html).join(' | ')}`),
  ).toEqual([])
}

test('two neighbors go from sign-up to reviews', async ({ browser }) => {
  const title = `Oak desk ${stamp}`
  const alice = await openAs(browser)
  const ben = await openAs(browser, PHONE)

  await test.step('both sign up', async () => {
    await Promise.all([signUp(alice.page, 'Alice', 'Requester'), signUp(ben.page, 'Ben', 'Offerer')])
  })

  await test.step('Alice posts a request from the main navigation', async () => {
    const { page } = alice
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Requests' }).click()
    await page.getByRole('button', { name: 'Post a request' }).click()
    await page.getByLabel('Title').fill(title)
    await page.getByLabel('Description').fill('Looking for a solid desk for a small home office.')
    await page.getByLabel('Up to ($)').fill('80')
    await page.getByRole('button', { name: 'Post request' }).click()
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
  })
  const requestPath = new URL(alice.page.url()).pathname

  await test.step('Ben finds it on a phone and makes an offer', async () => {
    const { page } = ben
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Requests' }).click()
    await page.getByLabel('Search requests').fill(title)
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
    // The request is also in the unfiltered list, so wait for the search itself.
    await expect(page.getByRole('button', { name: 'View request' })).toHaveCount(1)
    await page.getByRole('button', { name: 'View request' }).click()
    await expect(page).toHaveURL(new RegExp(`${requestPath}$`))
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
    // It is Alice's request, so Ben gets an offer form and no owner controls.
    await expect(page.getByRole('heading', { name: 'Manage' })).toHaveCount(0)
    await page.getByLabel('Amount ($)').fill('60')
    await page.getByLabel('Message to the requester').fill('I have one and can bring it over.')
    await page.getByRole('button', { name: 'Send offer' }).click()
    await expect(page.getByText('Offer sent.')).toBeVisible()
  })

  await test.step('Ben cannot edit the request', async () => {
    await ben.page.goto(`${requestPath}/edit`)
    await expect(ben.page.getByText('Only the person who posted this request can edit it.')).toBeVisible()
  })

  await test.step('Alice counters from her dashboard', async () => {
    const { page } = alice
    await page.goto('/dashboard')
    await expect(page.getByRole('button', { name: 'Accept $60' })).toBeVisible()
    await page.getByRole('button', { name: 'Counter', exact: true }).click()
    await page.getByLabel('Your amount ($)').fill('45')
    await page.getByLabel('Message', { exact: true }).fill('Would you take a little less?')
    await page.getByRole('button', { name: 'Send counteroffer' }).click()
    await expect(page.getByText('Nothing to answer')).toBeVisible()
  })

  await test.step('Ben sees her amount and proposes one in between', async () => {
    const { page } = ben
    await page.goto(requestPath)
    await expect(page.getByRole('list', { name: 'Counteroffers' })).toContainText('Alice countered $45')
    await expect(page.getByRole('button', { name: 'Accept $45' })).toBeVisible()
    await page.getByRole('button', { name: 'Counter', exact: true }).click()
    await page.getByLabel('Your amount ($)').fill('50')
    await page.getByLabel('Message', { exact: true }).fill('Meet in the middle?')
    await page.getByRole('button', { name: 'Send counteroffer' }).click()
    await expect(page.getByText('Counteroffer sent.')).toBeVisible()
  })

  await test.step('Alice accepts his latest amount and opens the conversation', async () => {
    const { page } = alice
    await page.goto(requestPath)
    await expect(page.getByText('I have one and can bring it over.')).toBeVisible()
    await page.getByRole('button', { name: 'Accept $50' }).click()
    await page.getByRole('button', { name: 'Open conversation' }).click()
    await expect(page.getByRole('region', { name: 'Conversation with Ben' })).toBeVisible()
    await expect(page.getByText(`For: ${title}`)).toBeVisible()
  })

  await test.step('Ben opens the conversation with the keyboard', async () => {
    const { page } = ben
    await page.goto(requestPath)
    await page.getByRole('button', { name: 'Open conversation' }).click()
    const pane = page.getByRole('region', { name: 'Conversation with Alice' })
    await expect(pane).toBeVisible()

    const back = page.getByRole('button', { name: 'Back to conversations' })
    await back.focus()
    await page.keyboard.press('Enter')
    await expect(pane).toBeHidden()
    const row = page.getByRole('button', { name: /Alice/ })
    await expect(row).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(pane).toBeVisible()
    await expect(pane).toBeFocused()
  })

  await test.step('they talk, and each sees the other without reloading', async () => {
    await alice.page.getByRole('textbox', { name: 'Message', exact: true }).fill('Does tomorrow work?')
    await alice.page.getByRole('button', { name: 'Send message' }).click()
    await expect(ben.page.getByRole('region').getByText('Does tomorrow work?')).toBeVisible()
    await ben.page.getByRole('textbox', { name: 'Message', exact: true }).fill('Tomorrow is great.')
    await ben.page.getByRole('button', { name: 'Send message' }).click()
    await expect(alice.page.getByRole('region', { name: /^Conversation/ }).getByText('Tomorrow is great.')).toBeVisible()
  })

  const aliceExchange = alice.page.getByRole('region', { name: 'Exchange' })
  const benExchange = ben.page.getByRole('region', { name: 'Exchange' })

  await test.step('Alice schedules a meetup and Ben sees it', async () => {
    await aliceExchange.getByRole('button', { name: 'Schedule meetup' }).click()
    await aliceExchange.getByLabel('Date and time').fill(tomorrow())
    await aliceExchange.getByLabel('Meeting place (optional)').fill('Library front steps')
    await aliceExchange.getByRole('button', { name: 'Save meetup' }).click()
    await expect(aliceExchange.getByText('Library front steps')).toBeVisible()
    await expect(benExchange.getByText('Library front steps')).toBeVisible()
  })

  await test.step('the exchange screen has no serious accessibility problem', async () => {
    await expectNoSeriousA11yIssues(alice.page, '[aria-label="Exchange"]')
    await expectNoSeriousA11yIssues(ben.page, '[aria-label="Exchange"]')
  })

  await test.step('Ben starts it, and both have to confirm it is complete', async () => {
    await benExchange.getByRole('button', { name: 'Start exchange' }).click()
    await aliceExchange.getByRole('button', { name: 'Mark complete' }).click()
    await expect(aliceExchange.getByText(/Waiting for Ben.* to confirm/)).toBeVisible()
    await expect(aliceExchange.getByRole('button', { name: 'Mark complete' })).toHaveCount(0)
    await expect(aliceExchange.getByRole('button', { name: 'Write review' })).toHaveCount(0)
    await expect(benExchange.getByText(/Alice.* marked this exchange complete/)).toBeVisible()
    await benExchange.getByRole('button', { name: 'Mark complete' }).click()
  })

  await test.step('both are prompted for a review and leave one', async () => {
    for (const [exchange, body] of [
      [aliceExchange, 'Ben was on time and the desk is lovely.'],
      [benExchange, 'Alice was friendly and easy to meet.'],
    ] as const) {
      await exchange.getByLabel('What was it like?').fill(body)
      await exchange.getByRole('button', { name: 'Write review' }).click()
      await expect(exchange.getByText('This exchange is complete and you have reviewed it.')).toBeVisible()
      await expect(exchange.getByRole('button', { name: 'Write review' })).toHaveCount(0)
    }
  })

  await test.step('the reviews are public on each passport', async () => {
    await alice.page.goto('/passport/me')
    await expect(alice.page.getByText('Alice was friendly and easy to meet.')).toBeVisible()
    await ben.page.goto('/passport/me')
    await expect(ben.page.getByText('Ben was on time and the desk is lovely.')).toBeVisible()
  })

  expect(alice.crashes).toEqual([])
  expect(ben.crashes).toEqual([])
  await alice.close()
  await ben.close()
})

/**
 * Cancelling and reporting only need an accepted offer to start from, so the
 * steps the journey above already proved are done through the API.
 */
async function acceptedExchange(request: APIRequestContext, label: string) {
  const register = async (name: string) => {
    const response = await request.post('/api/v1/auth/register', {
      data: { email: `${name}-${label}-${stamp}@example.com`, password: PASSWORD, firstName: name, lastName: 'Tester' },
    })
    expect(response.ok(), await response.text()).toBe(true)
    return (await response.json()) as { accessToken: string }
  }
  const post = async (token: string, path: string, data?: object) => {
    const response = await request.post(`/api/v1${path}`, { data, headers: { authorization: `Bearer ${token}` } })
    expect(response.ok(), await response.text()).toBe(true)
    return response.json()
  }
  const requester = await register('Rosa')
  const offerer = await register('Omar')
  const categories = (await (await request.get('/api/v1/categories')).json()) as Array<{ id: string }>
  const need = await post(requester.accessToken, '/requests', {
    categoryId: categories[0].id,
    title: `Ladder ${label} ${stamp}`,
    description: 'Need a tall ladder for the weekend.',
    mode: 'BUY',
  })
  const offer = await post(offerer.accessToken, `/requests/${need.id}/offers`, { message: 'You can have mine.' })
  const accepted = await post(requester.accessToken, `/requests/${need.id}/offers/${offer.id}/accept`)
  return { token: requester.accessToken, conversationId: accepted.conversation.id as string }
}

async function openExchange(browser: Browser, exchange: { token: string; conversationId: string }) {
  const session = await openAs(browser)
  await session.page.addInitScript(token => window.localStorage.setItem('neighborly.access_token', token), exchange.token)
  await session.page.goto(`/messages/${exchange.conversationId}`)
  return { ...session, panel: session.page.getByRole('region', { name: 'Exchange' }) }
}

test('an exchange can be cancelled, after confirming', async ({ browser, request }) => {
  const { panel, crashes, close } = await openExchange(browser, await acceptedExchange(request, 'cancel'))
  await panel.getByRole('button', { name: 'Cancel exchange' }).click()
  await panel.getByRole('button', { name: 'Keep exchange' }).click()
  await expect(panel.getByRole('button', { name: 'Schedule meetup' })).toBeVisible()
  await panel.getByRole('button', { name: 'Cancel exchange' }).click()
  await panel.getByRole('button', { name: 'Yes, cancel it' }).click()
  await expect(panel.getByText('This exchange was cancelled.')).toBeVisible()
  await expect(panel.getByRole('button')).toHaveCount(0)
  expect(crashes).toEqual([])
  await close()
})

test('a problem can be reported, and then only staff can close it', async ({ browser, request }) => {
  const { panel, crashes, close } = await openExchange(browser, await acceptedExchange(request, 'dispute'))
  await panel.getByRole('button', { name: 'Report a problem' }).click()
  await panel.getByRole('button', { name: 'Send to staff' }).click()
  await expect(panel.getByRole('alert')).toContainText('Describe the problem')
  await panel.getByLabel('What went wrong?').fill('They stopped replying after I accepted.')
  await panel.getByRole('button', { name: 'Send to staff' }).click()
  await expect(panel.getByText(/staff will review it/)).toBeVisible()
  await expect(panel.getByRole('button')).toHaveCount(0)
  expect(crashes).toEqual([])
  await close()
})

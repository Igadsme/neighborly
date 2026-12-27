import { expect, test, type APIRequestContext } from '@playwright/test'
import {
  browse,
  closeAll,
  expectNoSeriousA11yIssues,
  firstCategoryId,
  itemWith,
  localTime,
  makeStaff,
  member,
  newStamp,
  PHONE,
  tomorrow,
  type Member,
} from './helpers'

const stamp = newStamp()

async function sell(seller: Member, title: string, extra: object = {}) {
  return seller.post('/listings', {
    categoryId: await firstCategoryId(seller),
    title,
    description: 'Solid wood, pickup from the porch.',
    priceCents: 8000,
    condition: 'good',
    ...extra,
  })
}

async function pair(request: APIRequestContext, label: string) {
  return {
    seller: await member(request, `${label}-${stamp}`, 'Sana', 'Inman Park'),
    buyer: await member(request, `${label}-${stamp}`, 'Bo', 'Inman Park'),
  }
}

test('a listing offer becomes an exchange, and the item ends up sold', async ({ browser, request }) => {
  const { seller, buyer } = await pair(request, 'offer')
  const listing = await sell(seller, `Walnut shelf ${stamp}`)
  const path = `/listings/${listing.id}`
  const sana = await browse(browser, seller, path)
  const bo = await browse(browser, buyer, path, PHONE)

  await test.step('the buyer offers less, on a phone', async () => {
    await bo.page.getByRole('button', { name: 'Make offer' }).click()
    const dialog = bo.page.getByRole('dialog', { name: 'Make an offer' })
    await expectNoSeriousA11yIssues(bo.page, '[role="dialog"]')
    await dialog.getByRole('button', { name: 'Send offer' }).click()
    await expect(dialog.getByRole('alert')).toContainText('Enter an amount')
    await dialog.getByLabel('Your price in dollars').fill('50')
    await dialog.getByLabel('Message to the seller (optional)').fill('Can collect tonight.')
    await dialog.getByRole('button', { name: 'Send offer' }).click()
    await expect(bo.page.getByRole('region', { name: 'Offers' })).toContainText('Waiting for Sana to answer')
  })

  await test.step('the seller counters', async () => {
    await expect(sana.page.getByRole('button', { name: 'Make an offer' })).toHaveCount(0)
    await sana.page.reload()
    const offers = sana.page.getByRole('region', { name: 'Offers' })
    await expect(offers).toContainText('Can collect tonight.')
    await offers.getByRole('button', { name: 'Counter' }).click()
    await offers.getByLabel('New price in dollars').fill('65')
    await offers.getByRole('button', { name: 'Send price' }).click()
    await expect(offers).toContainText('Waiting for Bo to answer')
    await expect(offers.getByRole('button', { name: /^Accept/ })).toHaveCount(0)
  })

  await test.step('the buyer accepts, and the item is held for them', async () => {
    await bo.page.reload()
    const offers = bo.page.getByRole('region', { name: 'Offers' })
    await offers.getByRole('button', { name: 'Accept $65' }).click()
    await offers.getByRole('button', { name: 'Open exchange' }).click()
    await expect(bo.page.getByRole('region', { name: 'Conversation with Sana' })).toBeVisible()
    await sana.page.reload()
    await expect(sana.page.getByText('Reserved', { exact: true })).toBeVisible()
  })

  const theirs = bo.page.getByRole('region', { name: 'Exchange' })
  await test.step('they plan a meetup and move it', async () => {
    await expect(theirs).toContainText('$65')
    await theirs.getByRole('button', { name: 'Schedule meetup' }).click()
    await theirs.getByLabel('Date and time').fill(tomorrow())
    await theirs.getByLabel('Meeting place (optional)').fill('Library front steps')
    await theirs.getByRole('button', { name: 'Save meetup' }).click()
    await expect(theirs).toContainText('Library front steps')

    await sana.page.getByRole('region', { name: 'Offers' }).getByRole('button', { name: 'Open exchange' }).click()
    const hers = sana.page.getByRole('region', { name: 'Exchange' })
    await hers.getByRole('button', { name: 'Change time' }).click()
    await hers.getByLabel('Date and time').fill(localTime(48))
    await hers.getByLabel('Meeting place (optional)').fill('Coffee shop on the corner')
    await hers.getByRole('button', { name: 'Save new time' }).click()
    await expect(hers).toContainText('Coffee shop on the corner')
    await expect(theirs).toContainText('Coffee shop on the corner')
  })

  await test.step('both confirm, and the listing is sold', async () => {
    const hers = sana.page.getByRole('region', { name: 'Exchange' })
    await hers.getByRole('button', { name: 'Start exchange' }).click()
    await hers.getByRole('button', { name: 'Mark complete' }).click()
    await theirs.getByRole('button', { name: 'Mark complete' }).click()
    await expect(theirs.getByRole('button', { name: 'Write review' })).toBeVisible()
    await bo.page.goto(path)
    await expect(bo.page.getByText('Sold', { exact: true }).first()).toBeVisible()
    await expect(bo.page.getByRole('button', { name: 'Make an offer' })).toHaveCount(0)
  })
  await closeAll(sana, bo)
})

test('a cancelled reservation puts the item back on sale', async ({ browser, request }) => {
  const { seller, buyer } = await pair(request, 'reserve')
  const listing = await sell(seller, `Brass lamp ${stamp}`)
  const path = `/listings/${listing.id}`

  const bo = await browse(browser, buyer, path)
  await bo.page.getByRole('button', { name: 'Reserve item' }).filter({ visible: true }).click()
  const dialog = bo.page.getByRole('dialog', { name: 'Reserve this item' })
  await expect(dialog.getByLabel('Your price in dollars')).toHaveValue('80')
  await dialog.getByRole('button', { name: 'Ask to reserve' }).click()
  await expect(bo.page.getByRole('region', { name: 'Offers' })).toContainText('Waiting for Sana')

  const sana = await browse(browser, seller, '/dashboard')
  await sana.page.getByRole('button', { name: /^Offers/ }).first().click()
  const row = itemWith(sana.page.getByRole('region', { name: 'Offers on listings' }), `Brass lamp ${stamp}`)
  await expect(row).toContainText('Waiting for you')
  await row.getByRole('button', { name: 'View offer' }).click()
  const offers = sana.page.getByRole('region', { name: 'Offers' })
  await offers.getByRole('button', { name: 'Accept $80' }).click()
  await offers.getByRole('button', { name: 'Open exchange' }).click()
  const exchange = sana.page.getByRole('region', { name: 'Exchange' })
  await exchange.getByRole('button', { name: 'Cancel exchange' }).click()
  await expect(exchange).toContainText('The listing becomes available again')
  await exchange.getByRole('button', { name: 'Yes, cancel it' }).click()
  await expect(exchange).toContainText('This exchange was cancelled.')

  await bo.page.reload()
  await expect(bo.page.getByRole('button', { name: 'Make an offer' }).filter({ visible: true })).toBeEnabled()
  await closeAll(sana, bo)
})

test('staff decide a disputed exchange, and both people read why', async ({ browser, request }) => {
  const { seller, buyer } = await pair(request, 'dispute')
  const staff = await member(request, `dispute-${stamp}`, 'Maya')
  await makeStaff(staff)
  const title = `Road bike ${stamp}`
  const listing = await sell(seller, title)
  const offer = await buyer.post(`/listings/${listing.id}/offers`, { amountCents: 8000 })
  const accepted = await seller.post(`/listing-offers/${offer.id}/accept`, { amountCents: 8000 })
  const conversation = `/messages/${accepted.transaction?.conversationId ?? accepted.conversation?.id}`

  const bo = await browse(browser, buyer, conversation)
  const theirs = bo.page.getByRole('region', { name: 'Exchange' })
  await theirs.getByRole('button', { name: 'Report a problem' }).click()
  await theirs.getByLabel('What went wrong?').fill('The bike was already gone when I arrived.')
  await theirs.getByRole('button', { name: 'Send to staff' }).click()
  await expect(theirs).toContainText('staff will review it')

  const maya = await browse(browser, staff, '/home')
  await maya.page.getByRole('button', { name: /account|Maya/i }).first().click()
  await maya.page.getByRole('button', { name: 'Disputed exchanges' }).or(maya.page.getByRole('menuitem', { name: 'Disputed exchanges' })).first().click()
  const row = itemWith(maya.page, title)
  await expect(row).toContainText('The bike was already gone when I arrived.')
  await row.getByRole('button', { name: 'Decide' }).click()
  await expectNoSeriousA11yIssues(maya.page, 'main')
  await row.getByRole('radio', { name: /Cancel it/ }).check()
  await row.getByLabel('Reason').fill('The seller confirmed the bike was not there.')
  await row.getByRole('button', { name: 'Close exchange' }).click()
  await expect(maya.page.getByText(`"${title}" is closed. Both people have been told.`)).toBeVisible()

  const sana = await browse(browser, seller, conversation)
  for (const session of [bo, sana]) {
    await session.page.reload()
    await expect(session.page.getByRole('region', { name: 'Exchange' })).toContainText(
      'The seller confirmed the bike was not there.',
    )
  }
  // A member who is not staff gets nothing from the same address.
  await bo.page.goto('/staff/exchanges')
  await expect(bo.page.getByText(title)).toHaveCount(0)
  await closeAll(sana, bo, maya)
})

test('radius search finds nearby posts without publishing where they are', async ({ browser, request }) => {
  const seller = await member(request, `radius-${stamp}`, 'Sana')
  const buyer = await member(request, `radius-${stamp}`, 'Bo', 'East Atlanta')
  const near = `Plant stand near ${stamp}`
  const far = `Plant stand far ${stamp}`
  // No coordinates are sent. The server works them out from the neighborhood.
  await sell(seller, near, { neighborhood: 'Grant Park', city: 'Atlanta' })
  const away = await sell(seller, far, { neighborhood: 'Buckhead', city: 'Atlanta' })
  expect(JSON.stringify(await buyer.get(`/listings/${away.id}`))).not.toMatch(/latitude|longitude/)

  const bo = await browse(browser, buyer, '/explore')
  await bo.page.getByRole('main').getByRole('textbox', { name: 'Search listings' }).fill('Plant stand')
  await bo.page.getByRole('button', { name: 'Search', exact: true }).click()
  const slider = bo.page.getByLabel(/^Distance/).filter({ visible: true })
  await slider.fill('10')
  await expect(bo.page.getByText(far).first()).toBeVisible()
  await slider.fill('5')
  await expect(bo.page.getByText(far)).toHaveCount(0)
  await expect(bo.page.getByText(near).first()).toBeVisible()
  await closeAll(bo)
})

// Milestone 21: posting with a photo used to fail with "property categoryId
// should not exist", because the photo saves a draft and publishing then sent
// the whole form, category included, to the draft.
test('a neighbor posts an item with a photo from a phone', async ({ browser, request }) => {
  const seller = await member(request, `phone-photo-${stamp}`, 'Ama', 'Inman Park')
  const title = `Brass floor lamp ${stamp}`
  const ama = await browse(browser, seller, '/create', PHONE)
  const page = ama.page

  await test.step('they choose an item and fill in the details', async () => {
    await page.getByRole('button', { name: /Item for Sale/ }).click()
    await page.getByRole('button', { name: 'Continue →' }).click()
    await page.locator('#listing-title').fill(title)
    await page.locator('#listing-description').fill('Works well, warm light, pickup from the porch.')
    await page.locator('#listing-price').fill('40')
    await expect(page.locator('#listing-category')).not.toHaveValue('')
    await page.getByRole('button', { name: 'Continue →' }).click()
  })

  await test.step('they add a photo, which saves a draft', async () => {
    await expect(page.getByRole('heading', { name: 'Add photos' })).toBeVisible()
    await page.getByLabel('Add a photo').setInputFiles({
      name: 'lamp.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      ),
    })
    await expect(page.getByRole('button', { name: 'Remove photo 1' })).toBeVisible()
  })

  await test.step('they preview it, publish, and the listing goes live with its photo', async () => {
    await page.getByRole('button', { name: 'Continue →' }).click()
    await expect(page.getByRole('heading', { name: 'Preview your listing' })).toBeVisible()
    await page.getByRole('button', { name: 'Continue to publish →' }).click()
    await page.getByRole('button', { name: /Publish now/ }).click()
    await expect(page.getByRole('heading', { name: 'Listing published!' })).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
    type Row = { id: string; title: string; status: string }
    const mine = await seller.get<Row[] | { items: Row[] }>('/listings/mine')
    const rows = Array.isArray(mine) ? mine : mine.items
    const posted = rows.find(item => item.title === title)
    expect(posted?.status).toBe('PUBLISHED')
    const detail = await seller.get<{ images: unknown[] }>(`/listings/${posted!.id}`)
    expect(detail.images).toHaveLength(1)
  })

  await closeAll(ama)
})

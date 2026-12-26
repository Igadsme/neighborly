import { expect, test, type Page } from '@playwright/test'
import {
  browse,
  closeAll,
  expectNoSeriousA11yIssues,
  firstCategoryId,
  itemWith,
  localTime,
  member,
  newStamp,
  PHONE,
} from './helpers'

const stamp = newStamp()
const day = (offset: number) => localTime(offset * 24).slice(0, 10)

/** Changes the title in the open editor, then takes the post down. */
async function changeAndRemove(page: Page, openEditor: () => Promise<void>, title: string, label = 'Title') {
  const changed = `${title} updated`
  await openEditor()
  const editor = page.getByRole('dialog')
  await expectNoSeriousA11yIssues(page, '[role=dialog]')
  await editor.getByLabel(label, { exact: true }).fill(changed)
  await editor.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText(changed).first()).toBeVisible()
  await openEditor()
  await page.getByRole('dialog').getByRole('button', { name: /^Remove this/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Yes, remove it' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText(changed)).toHaveCount(0)
}

test('a request is drafted, published, and edited, and an offer on it is changed', async ({ browser, request }) => {
  const alma = await member(request, `ask-${stamp}`, 'Alma', 'Decatur')
  const finn = await member(request, `ask-${stamp}`, 'Finn', 'Midtown')
  const title = `Camping stove ${stamp}`

  const asker = await browse(browser, alma, '/requests/new')
  await test.step('Alma saves a draft and then publishes it', async () => {
    const { page } = asker
    await page.getByLabel('Title').fill(title)
    await page.getByLabel('Needed by').fill(day(9))
    await page.getByRole('button', { name: 'Save as draft' }).click()
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
    await page.getByRole('button', { name: 'Publish' }).click()
    await expect(page.getByText('Request updated.')).toBeVisible()
  })
  const path = new URL(asker.page.url()).pathname

  await test.step('she edits it', async () => {
    const { page } = asker
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await expect(page.getByLabel('Needed by')).toHaveValue(day(9))
    await page.getByLabel('Description').fill('A two burner stove for a weekend by the lake.')
    await page.getByLabel('Up to ($)').fill('75')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('A two burner stove for a weekend by the lake.')).toBeVisible()
  })

  const helper = await browse(browser, finn, path, PHONE)
  await test.step('Finn changes his offer before she answers', async () => {
    const { page } = helper
    await page.getByLabel('Amount ($)').fill('70')
    await page.getByLabel('Message to the requester').fill('Mine is nearly new.')
    await page.getByRole('button', { name: 'Send offer' }).click()
    await page.getByRole('button', { name: 'Change offer' }).click()
    await page.getByLabel('Your amount ($)').fill('65')
    await page.getByRole('button', { name: 'Save offer' }).click()
    await expect(page.getByText('Offer updated.')).toBeVisible()
    await asker.page.reload()
    await expect(asker.page.getByRole('button', { name: 'Accept $65' })).toBeVisible()
  })
  await closeAll(asker, helper)
})

test('an organizer edits a mission', async ({ browser, request }) => {
  const owen = await member(request, `mission-${stamp}`, 'Owen', 'Grant Park')
  const { id } = await owen.post<{ id: string }>('/missions', {
    title: `Tree planting ${stamp}`,
    description: 'Plant saplings along the south path.',
    category: 'CLEANUP',
    startAt: new Date(Date.now() + 48 * 3_600_000),
    endAt: new Date(Date.now() + 50 * 3_600_000),
    capacity: 5,
    publishNow: true,
  })
  const session = await browse(browser, owen, `/missions/${id}/edit`)
  const { page } = session
  await expect(page.getByLabel('Title')).toHaveValue(`Tree planting ${stamp}`)
  await page.getByLabel('Places').fill('8')
  const category = page.getByLabel('Category')
  const other = await category.locator('option').nth(2).getAttribute('value')
  await category.selectOption(other)
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Mission updated.')).toBeVisible()
  expect(await owen.get(`/missions/${id}`)).toMatchObject({ capacity: 8, category: other })
  await closeAll(session)
})

test('a borrower changes a request, and each side records the condition', async ({ browser, request }) => {
  const lars = await member(request, `loan-${stamp}`, 'Lars', 'Inman Park')
  const bea = await member(request, `loan-${stamp}`, 'Bea', 'Decatur')
  const item = await lars.post<{ id: string }>('/borrow/items', {
    categoryId: await firstCategoryId(lars),
    title: `Pressure washer ${stamp}`,
    description: 'Good for decks and driveways.',
    usageInstructions: 'Run water through it before starting.',
    maxBorrowDays: 10,
    minNoticeHours: 0,
    publish: true,
  })
  const lender = await browse(browser, lars, `/borrow/items/${item.id}/edit`)
  await lender.page.getByLabel('Maximum days').fill('12')
  await lender.page.getByRole('button', { name: 'Save changes' }).click()
  await expect.poll(async () => (await lars.get(`/borrow/items/${item.id}`)).maxBorrowDays).toBe(12)

  const borrower = await browse(browser, bea, `/borrow/items/${item.id}`, PHONE)
  const { page } = borrower
  await page.getByLabel('Pick up on').fill(day(2))
  await page.getByLabel('Return by').fill(day(4))
  await page.getByRole('button', { name: 'Send request' }).click()
  await page.getByRole('button', { name: 'Change my request' }).click()
  await expect(page.getByLabel('Pick up on')).toHaveValue(day(2))
  await page.getByLabel('Return by').fill(day(6))
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Request updated.')).toBeVisible()

  await lender.page.goto(new URL(page.url()).pathname)
  await lender.page.getByRole('button', { name: 'Approve' }).click()
  await expect(lender.page.getByText('Approved and booked.')).toBeVisible()
  await lender.page.getByText('Add a condition report').click()
  await lender.page.getByLabel('What you see (optional)').fill('Hose is new.')
  await lender.page.getByRole('button', { name: 'Save report' }).click()
  await expect(lender.page.getByText('Condition report added.')).toBeVisible()
  await expectNoSeriousA11yIssues(lender.page, '#main-content')
  await page.reload()
  await expect(itemWith(page, 'Hose is new.')).toBeVisible()
  await closeAll(lender, borrower)
})

test('people can edit and remove everything they post', async ({ browser, request }) => {
  const nell = await member(request, `edit-${stamp}`, 'Nell', 'Midtown')
  const session = await browse(browser, nell, '/home')
  const { page } = session

  await test.step('an item for sale', async () => {
    const listing = await nell.post<{ id: string }>('/listings', {
      categoryId: await firstCategoryId(nell),
      title: `Bookcase ${stamp}`,
      description: 'Five shelves, solid pine.',
      priceCents: 6000,
      condition: 'good',
      neighborhood: 'Midtown',
      city: 'Atlanta',
      pickupAvailable: true,
    })
    await page.goto('/my-listings')
    await itemWith(page, `Bookcase ${stamp}`).getByRole('button', { name: 'Edit' }).click()
    await page.getByLabel('Price').fill('45')
    await page.getByLabel('Condition').selectOption('fair')
    await page.getByLabel('Delivery').check()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByRole('heading', { name: 'Edit listing' })).toHaveCount(0)
    expect(await nell.get(`/listings/${listing.id}`)).toMatchObject({
      priceCents: 4500,
      condition: 'fair',
      deliveryAvailable: true,
      pickupAvailable: true,
    })
  })

  await test.step('a home', async () => {
    const title = `Garden flat ${stamp}`
    const home = await nell.post<{ id: string }>('/housing', {
      title,
      description: 'Ground floor with a small garden.',
      type: 'Apartment',
      listingType: 'rent',
      priceCents: 140_000,
      beds: 1,
      baths: 1,
      neighborhood: 'Midtown',
      city: 'Atlanta',
    })
    await changeAndRemove(
      page,
      async () => {
        await page.goto(`/housing?open=${home.id}`)
        await page.getByRole('button', { name: 'Edit your home' }).click()
      },
      title,
    )
  })

  await test.step('a job', async () => {
    const title = `Dog walker ${stamp}`
    const job = await nell.post<{ id: string }>('/jobs', {
      title,
      company: 'Nell and Co',
      description: 'Two walks a day, three days a week.',
      type: 'Part-time',
      level: 'Entry',
      salary: '$20/hr',
      location: 'Midtown, Atlanta',
      remote: 'On-site',
    })
    await changeAndRemove(
      page,
      async () => {
        await page.goto(`/jobs?open=${job.id}`)
        await page.getByRole('button', { name: 'Edit your job' }).click()
      },
      title,
    )
  })

  await test.step('a service', async () => {
    const title = `Window cleaning ${stamp}`
    const service = await nell.post<{ id: string }>('/services', {
      title,
      businessName: 'Nell and Co',
      description: 'Inside and out, up to two floors.',
      category: 'Cleaning',
      startingPriceCents: 5000,
      location: 'Midtown',
      availability: 'Weekdays',
    })
    await changeAndRemove(
      page,
      async () => {
        await page.goto(`/services?open=${service.id}`)
        await page.getByRole('button', { name: 'Edit your service' }).click()
      },
      title,
    )
  })

  await test.step('a community post', async () => {
    const title = `Quiet cafes ${stamp}`
    await nell.post('/community/posts', {
      type: 'discussion',
      title,
      body: 'Where do you go to read?',
      neighborhood: 'Midtown',
    })
    await changeAndRemove(
      page,
      async () => {
        await page.goto('/community')
        await page.getByRole('button', { name: new RegExp(`^Edit: ${title}`) }).click()
      },
      title,
    )
  })
  await closeAll(session)
})

test('saved things and followed neighbors can be found again', async ({ browser, request }) => {
  const seller = await member(request, `save-${stamp}`, 'Kai', 'Midtown')
  const buyer = await member(request, `save-${stamp}`, 'Ines', 'Decatur')
  const title = `Reading lamp ${stamp}`
  const listing = await seller.post<{ id: string }>('/listings', {
    categoryId: await firstCategoryId(seller),
    title,
    description: 'Warm light and a heavy base.',
    priceCents: 4000,
    condition: 'good',
    neighborhood: 'Midtown',
    city: 'Atlanta',
    pickupAvailable: true,
  })
  const session = await browse(browser, buyer, `/listings/${listing.id}`, PHONE)
  const { page } = session

  await test.step('Ines saves the lamp and follows Kai', async () => {
    const save = page.getByRole('button', { name: 'Save listing', exact: true }).first()
    await save.click()
    await expect(save).toHaveAttribute('aria-pressed', 'true')
    await page.goto(`/profile/${seller.id}`)
    await page.getByRole('button', { name: /^Follow Kai/ }).click()
    await expect(page.getByRole('button', { name: /^Following Kai/ })).toBeVisible()
  })

  await test.step('the price drop reaches her', async () => {
    await seller.patch(`/listings/${listing.id}`, { priceCents: 3000 })
    await page.goto('/saved')
    await page.getByRole('button', { name: 'Price Alerts' }).click()
    await expect(page.getByText(title).first()).toBeVisible()
    await expect
      .poll(async () => JSON.stringify(await buyer.get('/notifications')), { timeout: 20_000 })
      .toContain(title)
  })

  await test.step('she sees whom she follows', async () => {
    await page.goto('/profile')
    await page.getByRole('button', { name: /^Following/ }).click()
    await expect(page.getByText(/Kai/).first()).toBeVisible()
  })
  await closeAll(session)
})

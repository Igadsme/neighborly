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
} from './helpers'

const stamp = newStamp()
const day = (offset: number) => localTime(offset * 24).slice(0, 10)

test('an item is lent, extended, returned, and closed by both people', async ({ browser, request }) => {
  const lena = await member(request, `lend-${stamp}`, 'Lena', 'Inman Park')
  const bruno = await member(request, `lend-${stamp}`, 'Bruno', 'Decatur')
  const title = `Tile saw ${stamp}`
  const lender = await browse(browser, lena, '/borrow')
  const borrower = await browse(browser, bruno, '/borrow', PHONE)

  await test.step('Lena lists it', async () => {
    const { page } = lender
    await page.getByRole('button', { name: 'List an item to lend' }).click()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('heading', { name: 'Borrowing', exact: true })).toBeVisible()
    await page.goto('/borrow/new')
    await page.getByLabel('Title').fill(title)
    await page.getByLabel('Description').fill('Cuts porcelain tile cleanly.')
    await page.getByLabel('Usage instructions').fill('Fill the tray with water first.')
    await page.getByLabel('Maximum days').fill('10')
    await page.getByLabel('Notice (hours)').fill('0')
    await page.getByRole('button', { name: 'List it for borrowing' }).click()
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
  })

  await test.step('Bruno finds it on a phone and asks for it', async () => {
    const { page } = borrower
    await page.getByLabel('Search items').fill(title)
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await itemWith(page, title).getByRole('button', { name: 'View and request' }).click()
    await expect(page.getByRole('heading', { name: 'Manage your item' })).toHaveCount(0)
    await page.getByLabel('Pick up on').fill(day(2))
    await page.getByLabel('Return by').fill(day(4))
    await page.getByLabel('Message to the lender (optional)').fill('Doing a small bathroom.')
    await page.getByRole('button', { name: 'Send request' }).click()
    await expect(page.getByRole('heading', { name: 'Awaiting a decision' })).toBeVisible()
  })

  await test.step('Lena approves it from her list', async () => {
    const { page } = lender
    await page.goto('/borrow/mine')
    await page.getByRole('button', { name: "I'm lending" }).click()
    await itemWith(page, title).getByRole('button', { name: 'Open' }).click()
    await expect(page.getByText('Doing a small bathroom.')).toBeVisible()
    await page.getByRole('button', { name: 'Approve' }).click()
    await page.getByLabel('Pickup time').fill(tomorrow())
    await page.getByLabel('Meeting point (private to you two)').fill('Side gate')
    await page.getByRole('button', { name: 'Schedule pickup' }).click()
    await expect(page.getByText(/Meet at: Side gate/)).toBeVisible()
    await expectNoSeriousA11yIssues(page, 'main')
  })

  await test.step('the item only moves once both confirm the pickup', async () => {
    await borrower.page.reload()
    await expect(borrower.page.getByText(/Meet at: Side gate/)).toBeVisible()
    await borrower.page.getByRole('button', { name: 'I confirm' }).click()
    await expect(borrower.page.getByText(/Waiting on the lender/)).toBeVisible()
    await lender.page.reload()
    await lender.page.getByRole('button', { name: 'I confirm' }).click()
    await expect(lender.page.getByText('checked out', { exact: true })).toBeVisible()
  })

  await test.step('Bruno gets two more days', async () => {
    await borrower.page.reload()
    await borrower.page.getByLabel('Return by instead').fill(day(6))
    await borrower.page.getByRole('button', { name: 'Request an extension' }).click()
    await expect(borrower.page.getByText(/Extension requested until/)).toBeVisible()
    await lender.page.reload()
    await lender.page.getByRole('button', { name: 'Approve' }).click()
    await expect(lender.page.getByText('Originally agreed until')).toBeVisible()
  })

  await test.step('they return it and close it', async () => {
    await borrower.page.reload()
    await borrower.page.getByRole('button', { name: 'I am returning it' }).click()
    await borrower.page.getByRole('button', { name: 'I confirm' }).click()
    await expect(borrower.page.getByText(/Waiting on the lender/)).toBeVisible()
    await lender.page.reload()
    await lender.page.getByRole('button', { name: 'I confirm' }).click()
    await lender.page.getByRole('button', { name: 'Mark complete' }).click()
    await expect(lender.page.getByText('completed', { exact: true })).toBeVisible()
  })
  await closeAll(lender, borrower)
})

/** A borrowing where the item is already out, made through the API. */
async function itemOut(request: APIRequestContext, label: string) {
  const lena = await member(request, `${label}-${stamp}`, 'Lena', 'Inman Park')
  const bruno = await member(request, `${label}-${stamp}`, 'Bruno', 'Decatur')
  const title = `Pressure washer ${label} ${stamp}`
  const item = await lena.post('/borrow/items', {
    categoryId: await firstCategoryId(lena),
    title,
    description: 'Good for decks and driveways.',
    usageInstructions: 'Connect the hose first.',
    maxBorrowDays: 10,
    minNoticeHours: 0,
    publish: true,
  })
  const asked = await bruno.post(`/borrow/items/${item.id}/requests`, {
    startAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
    endAt: new Date(Date.now() + 4 * 86_400_000).toISOString(),
  })
  const id = asked.request?.id ?? asked.id
  await lena.post(`/borrow/requests/${id}/approve`)
  await lena.post(`/borrow/requests/${id}/pickup`, {
    scheduledAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
  })
  await bruno.post(`/borrow/requests/${id}/pickup/confirm`, { condition: 'good' })
  await lena.post(`/borrow/requests/${id}/pickup/confirm`, { condition: 'good' })
  return { lena, bruno, title, path: `/borrow/requests/${id}` }
}

test('staff decide a disputed borrowing, and the two people can finish it', async ({ browser, request }) => {
  const { lena, bruno, title, path } = await itemOut(request, 'dispute')
  const staff = await member(request, `borrow-${stamp}`, 'Maya')
  await makeStaff(staff)

  const lender = await browse(browser, lena, path)
  await lender.page.getByLabel('What happened?').fill('The wand came apart on the second day.')
  await lender.page.getByRole('button', { name: 'Open a dispute' }).click()
  await lender.page.getByRole('button', { name: 'Open dispute center' }).click()
  await lender.page.getByLabel('Add a photo').setInputFiles({
    name: 'wand.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  })
  await lender.page.getByLabel('Evidence note').fill('Broken wand')
  await lender.page.getByRole('button', { name: 'Upload evidence' }).click()
  const loaded = (page: typeof lender.page) =>
    expect
      .poll(() =>
        page
          .getByRole('img', { name: 'Broken wand' })
          .evaluate((image: HTMLImageElement) => image.naturalWidth)
          .catch(() => 0),
      )
      .toBeGreaterThan(0)
  await loaded(lender.page)

  const maya = await browse(browser, staff, '/staff/exchanges')
  const row = itemWith(maya.page.getByRole('region', { name: 'Disputed borrowings' }), title)
  await expect(row).toContainText('The wand came apart on the second day.')
  await row.getByRole('button', { name: 'See photos and history' }).click()
  await loaded(maya.page)
  await maya.page.goBack()
  await row.getByRole('button', { name: 'Decide' }).click()
  await row.getByRole('radio', { name: /Let them carry on/ }).check()
  await row.getByLabel('Reason').fill('The wand clips back on. Please finish the return.')
  await row.getByRole('button', { name: 'Save decision' }).click()
  await expect(maya.page.getByText(/is decided\. Both people have been told/)).toBeVisible()

  const borrower = await browse(browser, bruno, path)
  await expect(borrower.page.getByText(/The wand clips back on/)).toBeVisible()
  await borrower.page.getByRole('button', { name: 'I confirm' }).click()
  await lender.page.goto(path)
  await lender.page.getByRole('button', { name: 'I confirm' }).click()
  await expect(lender.page.getByRole('button', { name: 'Mark complete' })).toBeVisible()
  await closeAll(lender, borrower, maya)
})

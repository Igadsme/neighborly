import { expect, test } from '@playwright/test'
import {
  browse,
  closeAll,
  expectNoSeriousA11yIssues,
  firstCategoryId,
  itemWith,
  makeStaff,
  member,
  newStamp,
} from './helpers'

const stamp = newStamp()

test('a hidden review and a declined verification can both be appealed', async ({ browser, request }) => {
  const author = await member(request, stamp, 'Ana', 'Decatur')
  const subject = await member(request, stamp, 'Sol', 'Decatur')
  const staff = await member(request, stamp, 'Maya')
  await makeStaff(staff)
  const body = `Kind and on time ${stamp}`

  // One finished exchange, so that there is a real review to hide.
  const listing = await subject.post('/listings', {
    categoryId: await firstCategoryId(subject),
    title: `Reading chair ${stamp}`,
    description: 'Comfortable, no pets, no smoke.',
    priceCents: 2000,
    condition: 'good',
  })
  const offer = await author.post(`/listings/${listing.id}/offers`, { amountCents: 2000 })
  await subject.post(`/listing-offers/${offer.id}/accept`, { amountCents: 2000 })
  const [exchange] = await author.get<Array<{ id: string }>>('/transactions')
  await author.patch(`/transactions/${exchange.id}/status`, {
    status: 'SCHEDULED',
    startsAt: new Date(Date.now() + 86_400_000).toISOString(),
  })
  await author.patch(`/transactions/${exchange.id}/status`, { status: 'IN_PROGRESS' })
  await author.patch(`/transactions/${exchange.id}/status`, { status: 'COMPLETED' })
  await subject.patch(`/transactions/${exchange.id}/status`, { status: 'COMPLETED' })
  const review = await author.post('/reviews', {
    transactionId: exchange.id,
    subjectId: subject.id,
    rating: 5,
    body,
  })
  await staff.post(`/passport/staff/reviews/${review.id}/hide`, { reason: 'Reported as unfair' })

  const ana = await browse(browser, author, '/passport/settings')
  await test.step('Ana appeals the hidden review', async () => {
    const { page } = ana
    const row = itemWith(page, body)
    await row.getByRole('button', { name: 'Appeal this decision' }).click()
    await row.getByLabel('Why should a moderator look again?').fill('I only wrote what happened.')
    await expectNoSeriousA11yIssues(page, 'main')
    await row.getByRole('button', { name: 'Send appeal' }).click()
    await expect(page.getByText('Your appeal was sent. A moderator will look again.')).toBeVisible()
    await expect(itemWith(page, 'I only wrote what happened.')).toBeVisible()
  })

  await test.step('Ana asks for a community reference', async () => {
    const { page } = ana
    await page.getByRole('button', { name: /^Verification/ }).click()
    await page.getByLabel('Why do you live here?').fill(`Ten years on this street ${stamp}`)
    await page.getByRole('button', { name: 'Request community reference' }).click()
    await expect(page.getByText('Sent for moderator review.')).toBeVisible()
  })

  const maya = await browse(browser, staff, '/staff')
  await test.step('staff uphold the review appeal and turn the verification down', async () => {
    const { page } = maya
    await page.getByRole('button', { name: 'Appeals' }).click()
    await itemWith(page, 'I only wrote what happened.').getByRole('button', { name: 'Resolve in their favor' }).click()
    await page.getByLabel(/^Reason for/).fill('Nothing in it breaks the rules.')
    await page.getByRole('button', { name: 'Confirm' }).click()
    await expect(page.getByText('Appeal resolved.')).toBeVisible()
    await page.getByRole('button', { name: 'Verifications' }).click()
    await itemWith(page, `Ten years on this street ${stamp}`).getByRole('button', { name: 'Decline' }).click()
    await expect(page.getByText('Declined.')).toBeVisible()
  })

  await test.step('the review is back, and Ana appeals the verification', async () => {
    const { page } = ana
    await page.reload()
    await expect(itemWith(page, body).getByRole('button', { name: 'Appeal this decision' })).toHaveCount(0)
    await page.getByRole('button', { name: /^Verification/ }).click()
    await page.getByRole('button', { name: 'Appeal this decision' }).click()
    await page.getByLabel('Why should a moderator look again?').fill('Ask the garden club about me.')
    await page.getByRole('button', { name: 'Send appeal' }).click()
    await expect(itemWith(page, 'Ask the garden club about me.')).toBeVisible()
  })

  await test.step('staff uphold that one too, and it is approved', async () => {
    await maya.page.getByRole('button', { name: 'Appeals' }).click()
    await itemWith(maya.page, 'Ask the garden club about me.')
      .getByRole('button', { name: 'Resolve in their favor' })
      .click()
    await maya.page.getByLabel(/^Reason for/).fill('The garden club confirmed it.')
    await maya.page.getByRole('button', { name: 'Confirm' }).click()
    await expect(maya.page.getByText('Appeal resolved.')).toBeVisible()
    await ana.page.reload()
    await ana.page.getByRole('button', { name: /^Verification/ }).click()
    await expect(ana.page.getByText('approved', { exact: true })).toBeVisible()
  })
  await closeAll(ana, maya)
})

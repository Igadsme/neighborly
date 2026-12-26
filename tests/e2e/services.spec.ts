import { expect, test } from '@playwright/test'
import { browse, closeAll, expectNoSeriousA11yIssues, itemWith, member, newStamp, PHONE } from './helpers'

const stamp = newStamp()

test('a provider lists a service, prices one quote request, and declines another', async ({ browser, request }) => {
  const provider = await member(request, stamp, 'Pia', 'Decatur')
  const customer = await member(request, stamp, 'Cal', 'Inman Park')
  const other = await member(request, stamp, 'Dot', 'Midtown')
  const title = `Gutter cleaning ${stamp}`

  const pia = await browse(browser, provider, '/services')
  await test.step('Pia offers a service', async () => {
    const { page } = pia
    await page.getByRole('button', { name: /Become a provider/ }).click()
    await page.getByPlaceholder('Service title').fill(title)
    await page.getByPlaceholder('Business name').fill('Pia and Co')
    await page.getByPlaceholder('What do you offer?').fill('Gutters cleared and flushed.')
    await page.getByPlaceholder('Starting price in dollars').fill('90')
    await page.getByPlaceholder('Location').fill('Decatur')
    await page.getByPlaceholder('Availability').fill('Weekends')
    await page.getByRole('button', { name: 'Publish service' }).click()
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
  })

  const cal = await browse(browser, customer, '/services', PHONE)
  await test.step('Cal asks for a quote on a phone', async () => {
    const { page } = cal
    await page.getByPlaceholder('What service do you need?').fill(title)
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
    await page.getByRole('button', { name: 'Request quote' }).first().click()
    await page.getByPlaceholder(/2BR apartment/).fill('Two storeys, full of leaves.')
    await page.getByPlaceholder(/Street address/).fill('12 Example Street')
    await page.getByRole('button', { name: /Send request/ }).click()
    await expect(page.getByText('Request sent!')).toBeVisible()
  })
  const serviceId = (await customer.get<Array<{ service: { id: string } }>>('/services/quotes/mine'))[0].service.id
  await other.post(`/services/${serviceId}/quotes`, { notes: 'Can you come today please?' })

  await test.step('Pia sees the address only after accepting, and names a price', async () => {
    const { page } = pia
    await page.goto('/services/quotes')
    const row = itemWith(page, 'Cal')
    await expect(row).toContainText('Two storeys, full of leaves.')
    await expect(row).not.toContainText('12 Example Street')
    await row.getByRole('button', { name: 'Accept' }).click()
    await row.getByLabel('Your price in dollars (optional)').fill('120')
    await expectNoSeriousA11yIssues(page, 'main')
    await row.getByRole('button', { name: 'Confirm' }).click()
    await expect(row).toContainText('12 Example Street')
    await expect(row).toContainText('$120')
    await itemWith(page, 'Dot').getByRole('button', { name: 'Decline' }).click()
    await expect(itemWith(page, 'Dot')).toContainText('Declined')
  })

  await test.step('Cal sees the price and can write to Pia', async () => {
    const { page } = cal
    await page.goto('/services/quotes')
    const row = itemWith(page, title)
    await expect(row).toContainText('Accepted')
    await expect(row).toContainText('$120')
    await row.getByRole('button', { name: 'Message provider' }).click()
    await expect(page.getByRole('region', { name: 'Conversation with Pia' })).toBeVisible()
  })
  await closeAll(pia, cal)
})

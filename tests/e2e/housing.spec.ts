import { expect, test } from '@playwright/test'
import { browse, closeAll, member, newStamp, PHONE } from './helpers'

const stamp = newStamp()

test('a renter finds a home and the owner answers', async ({ browser, request }) => {
  const owner = await member(request, stamp, 'Hana', 'Midtown')
  const renter = await member(request, stamp, 'Rui', 'Decatur')
  const title = `Sunny two bedroom ${stamp}`
  await owner.post('/housing', {
    title,
    description: 'Top floor with a balcony and a washer.',
    type: 'Apartment',
    listingType: 'rent',
    priceCents: 123_400,
    beds: 2,
    baths: 1,
    neighborhood: 'Midtown',
    city: 'Atlanta',
    pets: true,
  })

  const rui = await browse(browser, renter, '/housing', PHONE)
  await rui.page.getByLabel('Home type').selectOption('Apartment')
  await rui.page.getByLabel('Minimum bedrooms').selectOption('2')
  await rui.page.getByPlaceholder('Max/mo').fill('1300')
  await rui.page.getByText('Pet-friendly').click()
  const home = rui.page.getByRole('heading', { name: title })
  await expect(home).toBeVisible()
  // Too expensive now, so it has to disappear.
  await rui.page.getByPlaceholder('Max/mo').fill('1200')
  await expect(home).toHaveCount(0)
  await rui.page.getByPlaceholder('Max/mo').fill('1300')
  await expect(home).toBeVisible()
  // Newest first, so this home is the first card.
  await rui.page.getByRole('button', { name: 'Message', exact: true }).first().click()
  await expect(rui.page.getByRole('region', { name: 'Conversation with Hana' })).toContainText(title)

  const hana = await browse(browser, owner, '/messages')
  await hana.page.getByRole('button', { name: /Rui's avatar/ }).click()
  await expect(hana.page.getByRole('region', { name: 'Conversation with Rui' })).toContainText(title)
  await hana.page.getByRole('textbox', { name: 'Message', exact: true }).fill('Yes, come and see it on Saturday.')
  await hana.page.getByRole('button', { name: 'Send message' }).click()
  await expect(
    rui.page.getByRole('region', { name: 'Conversation with Hana' }).getByText('Yes, come and see it on Saturday.'),
  ).toBeVisible()
  await closeAll(rui, hana)
})

import { expect, test } from '@playwright/test'
import { browse, closeAll, expectNoSeriousA11yIssues, localTime, member, newStamp, PHONE } from './helpers'

const stamp = newStamp()

test('neighbors post, reply, meet, and give things away', async ({ browser, request }) => {
  const gia = await browse(browser, await member(request, stamp, 'Gia', 'Decatur'), '/community')
  const noel = await browse(browser, await member(request, stamp, 'Noel', 'Inman Park'), '/community', PHONE)
  /** The card that holds this text, up to the element with its own buttons. */
  const card = (page: typeof gia.page, text: string, button: RegExp | string) =>
    page
      .locator('div')
      .filter({ hasText: text })
      .filter({ has: page.getByRole('button', { name: button }) })
      .last()

  await test.step('a post gets a reply', async () => {
    const title = `Best peaches ${stamp}`
    await gia.page.getByRole('main').getByRole('button', { name: 'Post', exact: true }).click()
    await gia.page.getByPlaceholder('Give your post a title...').fill(title)
    await gia.page.getByPlaceholder('What do you want to share with your neighborhood?').fill('Where do you buy yours?')
    await gia.page.getByRole('button', { name: 'Post', exact: true }).last().click()
    await expect(gia.page.getByRole('heading', { name: title })).toBeVisible()

    await noel.page.reload()
    await card(noel.page, title, /replies/).getByRole('button', { name: /replies/ }).click()
    await noel.page.getByPlaceholder('Write a reply...').fill('The Saturday market.')
    await noel.page.getByRole('button', { name: 'Reply', exact: true }).click()
    await expect(noel.page.getByText('The Saturday market.')).toBeVisible()
    await gia.page.reload()
    await card(gia.page, title, /1 replies/).getByRole('button', { name: /1 replies/ }).click()
    await expect(gia.page.getByText('The Saturday market.')).toBeVisible()
  })

  await test.step('an event is created, and an RSVP is remembered', async () => {
    const title = `Porch concert ${stamp}`
    await gia.page.getByRole('button', { name: /Events/ }).click()
    await gia.page.getByRole('button', { name: /Create event/ }).click()
    const dialog = gia.page.getByRole('dialog', { name: 'Create an event' })
    await expect(dialog.getByLabel('Neighborhood')).toHaveValue('Decatur')
    await dialog.getByLabel('Title').fill(title)
    await dialog.getByLabel('Date and time').fill(localTime(-24))
    await dialog.getByRole('button', { name: 'Publish event' }).click()
    await expect(dialog.getByRole('alert')).toContainText('in the future')
    await expectNoSeriousA11yIssues(gia.page, '[role="dialog"]')
    await dialog.getByLabel('Date and time').fill(localTime(72))
    await dialog.getByLabel('Details (optional)').fill('Bring a chair.')
    await dialog.getByRole('button', { name: 'Publish event' }).click()
    await expect(dialog).toHaveCount(0)

    await noel.page.reload()
    await noel.page.getByRole('button', { name: /Events/ }).click()
    await expect(card(noel.page, title, /RSVP/)).toContainText('Bring a chair.')
    await card(noel.page, title, /RSVP/).getByRole('button', { name: 'RSVP' }).click()
    await expect(card(noel.page, title, /Going/)).toContainText('1')
    await noel.page.reload()
    await noel.page.getByRole('button', { name: /Events/ }).click()
    await expect(card(noel.page, title, /Going/)).toBeVisible()
  })

  await test.step('a giveaway is claimed once', async () => {
    const item = `Moving boxes ${stamp}`
    await gia.page.getByRole('button', { name: /Giveaways/ }).click()
    await gia.page.getByRole('button', { name: /Give something/ }).click()
    await gia.page.getByPlaceholder('What are you giving away?').fill(item)
    await gia.page.getByRole('button', { name: 'Publish', exact: true }).click()
    await expect(gia.page.getByText(item)).toBeVisible()
    await noel.page.reload()
    await noel.page.getByRole('button', { name: /Giveaways/ }).click()
    await card(noel.page, item, /take it/).getByRole('button', { name: /take it/ }).click()
    await gia.page.reload()
    await gia.page.getByRole('button', { name: /Giveaways/ }).click()
    const given = gia.page.getByText(item).locator('..')
    await expect(given).toContainText('Claimed')
    await expect(given.getByRole('button', { name: /take it/ })).toHaveCount(0)
  })

  await test.step('someone who found a lost thing can write to its owner', async () => {
    const item = `Grey cat ${stamp}`
    await gia.page.getByRole('button', { name: /Lost & Found/ }).first().click()
    await gia.page.getByRole('button', { name: /Post lost/ }).click()
    await gia.page.getByPlaceholder('What was lost or found?').fill(item)
    await gia.page.getByRole('button', { name: 'Publish', exact: true }).click()
    await expect(gia.page.getByText(item)).toBeVisible()
    await noel.page.reload()
    await noel.page.getByRole('button', { name: /Lost & Found/ }).first().click()
    await card(noel.page, item, /Contact/).getByRole('button', { name: /Contact/ }).click()
    await expect(noel.page.getByRole('region', { name: 'Conversation with Gia' })).toContainText(item)
  })
  await closeAll(gia, noel)
})

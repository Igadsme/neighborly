import { expect, test } from '@playwright/test'
import { browse, closeAll, makeStaff, member, newStamp } from './helpers'

/**
 * Milestones 23 to 25 in a real browser against the real API:
 * a forgiving search across every kind of post, staff acting on a report
 * from one screen with the owner told, and photos on posts and profiles.
 */
const stamp = newStamp()

// A real 2x2 PNG. The API re-encodes every upload, so it has to be a photo.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==',
  'base64',
)
const photo = (name: string) => ({ name, mimeType: 'image/png', buffer: PNG })

test('a misspelled search finds a home and a service, not only items for sale', async ({ browser, request }) => {
  const owner = await member(request, stamp, 'Lena', 'Midtown')
  const seeker = await member(request, stamp, 'Omar', 'Decatur')
  const home = `Bookcase loft ${stamp}`
  await owner.post('/housing', {
    title: home,
    description: 'Built-in oak bookcases along one wall.',
    type: 'Apartment',
    listingType: 'rent',
    priceCents: 150_000,
    beds: 1,
    baths: 1,
    neighborhood: 'Midtown',
    city: 'Atlanta',
  })
  const service = `Oak bookcase repair ${stamp}`
  await owner.post('/services', {
    title: service,
    businessName: 'Lena Woodworks',
    description: 'Fixing wobbly oak bookcases and shelves.',
    category: 'Repair',
    startingPriceCents: 6000,
    location: 'Midtown, Atlanta',
    availability: 'Weekdays',
  })

  const omar = await browse(browser, seeker, '/explore')
  // Plural, reordered words and a one-letter typo all still match.
  await omar.page.getByPlaceholder('Search listings...').fill(`bookcases oak ${stamp}`)
  await omar.page.getByPlaceholder('Search listings...').press('Enter')
  const also = omar.page.getByRole('region', { name: 'Also on Neighborly' })
  await expect(also.getByText(home)).toBeVisible()
  await expect(also.getByText(service)).toBeVisible()

  await omar.page.getByPlaceholder('Search listings...').fill(`bookcse ${stamp}`)
  await omar.page.getByPlaceholder('Search listings...').press('Enter')
  await expect(also.getByText(home)).toBeVisible()
  await also.getByRole('button', { name: new RegExp(home) }).click()
  await expect(omar.page).toHaveURL(/\/housing/)
  await expect(omar.page.getByRole('dialog').getByText(home).first()).toBeVisible()
  await closeAll(omar)
})

test('staff see what was reported, dismiss one report and take a home down, and the owner is told', async ({
  browser,
  request,
}) => {
  const owner = await member(request, `safety-${stamp}`, 'Ines', 'Midtown')
  const neighbor = await member(request, `safety-${stamp}`, 'Paul', 'Midtown')
  const second = await member(request, `safety-${stamp}`, 'Quinn', 'Midtown')
  const staff = await member(request, `safety-${stamp}`, 'Rosa')
  await makeStaff(staff)
  const title = `Too good to be true ${stamp}`
  const home = await owner.post<{ id: string }>('/housing', {
    title,
    description: 'Send a deposit by gift card before you see it.',
    type: 'Apartment',
    listingType: 'rent',
    priceCents: 40_000,
    beds: 3,
    baths: 2,
    neighborhood: 'Midtown',
    city: 'Atlanta',
  })

  // The neighbor reports the home from its own screen.
  const paul = await browse(browser, neighbor, `/housing?open=${home.id}`)
  await paul.page.getByRole('button', { name: `Report this home: ${title}` }).click()
  await paul.page.getByLabel('What is wrong?').selectOption('SCAM')
  await paul.page.getByRole('button', { name: 'Send report' }).click()
  await expect(paul.page.getByText(/Report sent/)).toBeVisible()
  // A second report, from another neighbor, that staff will dismiss.
  await second.post('/safety/reports', { targetType: 'HOUSING', targetId: home.id, reason: 'SPAM', details: `Duplicate ${stamp}` })

  const rosa = await browse(browser, staff, '/reports')
  const reports = rosa.page.getByRole('listitem').filter({ hasText: title })
  await expect(reports).toHaveCount(2)
  // Staff can judge it without leaving the queue.
  await expect(reports.first().getByLabel('Reported content')).toContainText('gift card')
  await expect(reports.first().getByLabel('Reported content')).toContainText('Posted by Ines')

  await reports.filter({ hasText: `Duplicate ${stamp}` }).getByRole('button', { name: 'Dismiss' }).click()
  await expect(rosa.page.getByRole('listitem').filter({ hasText: title })).toHaveCount(1)
  await rosa.page.getByRole('listitem').filter({ hasText: title }).getByRole('button', { name: 'Hide' }).click()
  await expect(rosa.page.getByRole('listitem').filter({ hasText: title })).toHaveCount(0)

  await rosa.page.getByRole('navigation', { name: 'Report status' }).getByRole('button', { name: 'Resolved' }).click()
  await expect(rosa.page.getByRole('listitem').filter({ hasText: title }).filter({ hasText: 'Dismissed' })).toHaveCount(1)

  const ines = await browse(browser, owner, '/notifications')
  await expect(ines.page.getByText(`Your home listing "${title}" was taken down`)).toBeVisible()
  await closeAll(paul, rosa, ines)
})

test('a home posted with photos shows them, and a member adds a profile picture', async ({ browser, request }) => {
  const owner = await member(request, `photos-${stamp}`, 'Tara', 'Decatur')
  const renter = await member(request, `photos-${stamp}`, 'Umar', 'Decatur')
  const title = `Garden cottage ${stamp}`

  const tara = await browse(browser, owner, '/listings/new?type=housing')
  await tara.page.getByLabel('Title').fill(title)
  await tara.page.getByLabel('Description').fill('Two bedrooms with a back garden.')
  await tara.page.getByLabel('Neighborhood').selectOption('Decatur')
  await tara.page.getByLabel('Monthly rent').fill('1600')
  await tara.page.getByLabel('Photos of the home (optional)').setInputFiles([photo('front.png'), photo('garden.png')])
  await expect(tara.page.getByRole('button', { name: 'Remove garden.png' })).toBeVisible()
  await tara.page.getByRole('button', { name: 'Post housing' }).click()
  // The notice is also read out by a live region, so take the visible one.
  await expect(tara.page.getByText(`"${title}" was created.`).first()).toBeVisible()
  await expect(tara.page.getByText(/did not upload/)).toHaveCount(0)

  const umar = await browse(browser, renter, '/housing')
  const card = umar.page.getByRole('img', { name: title }).first()
  await expect(card).toBeVisible()
  await expect(card).toHaveAttribute('src', /\/api\/v1\/media\/housing\//)
  // The photo really loads for a neighbor, not just its address.
  await expect.poll(() => card.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)

  await tara.page.goto('/account')
  await tara.page.getByLabel('Profile picture').setInputFiles(photo('me.png'))
  await expect(tara.page.getByText('Profile picture saved.')).toBeVisible()
  await expect(tara.page.locator('img[src*="/api/v1/media/avatars/"]').first()).toBeVisible()
  await closeAll(tara, umar)
})

test('Post Listing opens the event and lost and found forms, and prices show a dollar sign', async ({
  browser,
  request,
}) => {
  const seller = await member(request, `touches-${stamp}`, 'Vera', 'Midtown')
  const categoryId = (await seller.get<Array<{ id: string; slug: string }>>('/categories')).find(row => row.slug !== 'housing')!.id
  await seller.post('/listings', {
    title: `Walnut desk ${stamp}`,
    description: 'Solid walnut writing desk.',
    categoryId,
    priceCents: 4500,
    condition: 'good',
  })
  const vera = await browse(browser, seller, '/create')
  await vera.page.getByRole('button', { name: /Event/ }).click()
  await vera.page.getByRole('button', { name: 'Continue →' }).click()
  await expect(vera.page.getByRole('dialog', { name: 'Create an event' })).toBeVisible()

  await vera.page.goto('/create')
  await vera.page.getByRole('button', { name: /Lost & Found/ }).click()
  await vera.page.getByRole('button', { name: 'Continue →' }).click()
  await expect(vera.page.getByRole('dialog', { name: 'Post lost or found' })).toBeVisible()

  await vera.page.goto('/my-listings')
  await expect(vera.page.getByRole('listitem').filter({ hasText: `Walnut desk ${stamp}` })).toContainText('$45')
  await closeAll(vera)
})

test('the API refuses a title made only of spaces', async ({ request }) => {
  const poster = await member(request, `spaces-${stamp}`, 'Wren', 'Midtown')
  const response = await request.post('/api/v1/requests', {
    headers: { authorization: `Bearer ${poster.token}` },
    data: { title: '     ', description: 'Looking for a ladder to borrow.', mode: 'BORROW', publish: true },
  })
  expect(response.status()).toBe(400)
  expect(await response.text()).toMatch(/title must have at least/)
})

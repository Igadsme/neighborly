import { expect, test } from '@playwright/test'
import { browse, closeAll, expectNoSeriousA11yIssues, itemWith, localTime, member, newStamp, PHONE } from './helpers'

const stamp = newStamp()

test('a mission is organized, filled, attended, and credited', async ({ browser, request }) => {
  const olga = await member(request, stamp, 'Olga', 'Grant Park')
  const vic = await member(request, stamp, 'Vic', 'Inman Park')
  const wen = await member(request, stamp, 'Wen', 'Inman Park')
  const title = `Creek cleanup ${stamp}`
  const organizer = await browse(browser, olga, '/missions')
  const volunteer = await browse(browser, vic, '/missions', PHONE)

  await test.step('Olga publishes a mission with one place', async () => {
    const { page } = organizer
    await page.getByRole('button', { name: 'Organize a mission' }).click()
    await page.getByLabel('Title').fill(title)
    await page.getByLabel('What will people do?').fill('Pick up litter along the creek for two hours.')
    await page.getByLabel('Places').fill('1')
    await page.getByLabel('Starts').fill(localTime(24))
    await page.getByLabel('Ends').fill(localTime(26))
    await page.getByLabel('City').fill('Atlanta')
    await page.getByLabel('Neighborhood').fill('Grant Park')
    await page.getByLabel('Meeting point').fill('North footbridge')
    const publishNow = page.getByLabel('Publish now')
    if (!(await publishNow.isChecked())) await publishNow.check()
    await page.getByRole('button', { name: 'Publish mission' }).click()
    await expect(page.getByText('Organizer dashboard')).toBeVisible()
    await expectNoSeriousA11yIssues(page, 'main')
    // Backing out of the editor returns to this mission.
    await page.getByRole('button', { name: 'Edit details' }).click()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByText('Organizer dashboard')).toBeVisible()
  })
  const path = new URL(organizer.page.url()).pathname.replace(/\/manage$/, '')

  await test.step('Vic joins on a phone and only then sees where to meet', async () => {
    const { page } = volunteer
    await page.goto(path)
    await expect(page.getByText('North footbridge')).toHaveCount(0)
    await page.getByRole('button', { name: 'Join this mission' }).click()
    await expect(page.getByText('North footbridge')).toBeVisible()
  })

  const second = await browse(browser, wen, path)
  await test.step('Wen has to wait, and gets the place when Vic leaves', async () => {
    await second.page.getByRole('button', { name: 'Join the waitlist' }).click()
    await expect(second.page.getByText('waitlisted', { exact: true })).toBeVisible()
    await expect(second.page.getByText('North footbridge')).toHaveCount(0)
    await volunteer.page.getByRole('button', { name: 'Leave this mission' }).click()
    await expect(volunteer.page.getByRole('button', { name: /^Join/ })).toBeVisible()
    await second.page.reload()
    await expect(second.page.getByText('North footbridge')).toBeVisible()
  })

  await test.step('attendance is confirmed by the organizer, not by the volunteer', async () => {
    await second.page.getByRole('button', { name: 'I am here' }).click()
    await expect(second.page.getByText(/Waiting for the organizer to confirm/)).toBeVisible()
    await organizer.page.reload()
    await itemWith(organizer.page, 'Wen').getByRole('button', { name: 'Confirm they were there' }).click()
    await expect(organizer.page.getByText('Attendance confirmed.')).toBeVisible()
    await organizer.page.getByRole('button', { name: 'Mark complete' }).click()
    await expect(organizer.page.getByText('Mission completed.')).toBeVisible()
  })

  await test.step('Wen has it on her record', async () => {
    await second.page.reload()
    await second.page.getByRole('button', { name: 'See my community record' }).click()
    await expect(itemWith(second.page, title)).toBeVisible()
    await expect(second.page.getByText('Verified missions').locator('..')).toContainText('1')
  })
  await closeAll(organizer, volunteer, second)
})

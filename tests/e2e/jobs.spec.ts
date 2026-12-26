import { expect, test } from '@playwright/test'
import { browse, closeAll, expectNoSeriousA11yIssues, itemWith, member, newStamp, PHONE } from './helpers'

const stamp = newStamp()

test('someone applies for a job, and the employer reads it and writes back', async ({ browser, request }) => {
  const employer = await member(request, stamp, 'Edna', 'Decatur')
  const applicant = await member(request, stamp, 'Abel', 'Inman Park')
  const title = `Weekend barista ${stamp}`
  await employer.post('/jobs', {
    title,
    company: 'Corner Cafe',
    description: 'Make coffee on Saturdays and Sundays.',
    type: 'Part-time',
    level: 'Entry',
    salary: '$18/hr',
    location: 'Decatur, Atlanta',
    remote: 'On-site',
  })

  const abel = await browse(browser, applicant, '/jobs', PHONE)
  await abel.page.getByPlaceholder('Job title, keyword, or company...').fill(title)
  await abel.page.getByRole('button', { name: 'Search jobs' }).click()
  await abel.page.getByRole('button', { name: title, exact: true }).click()
  await abel.page.getByLabel('Message to the employer (optional)').fill('I pulled shots for three years.')
  await abel.page.getByRole('button', { name: /Apply now/ }).click()
  await expect(abel.page.getByRole('button', { name: /Applied/ })).toBeVisible()

  const edna = await browse(browser, employer, '/jobs')
  await edna.page.getByRole('button', { name: 'Applicants for your jobs' }).click()
  const post = edna.page.getByRole('region', { name: title })
  await expect(post).toContainText('1 applicant')
  await expect(itemWith(post, 'Abel')).toContainText('I pulled shots for three years.')
  await expectNoSeriousA11yIssues(edna.page, 'main')
  await itemWith(post, 'Abel').getByRole('button', { name: 'Message' }).click()
  await expect(edna.page.getByRole('region', { name: 'Conversation with Abel' })).toContainText(title)

  // Applicants stay private to whoever posted the job.
  await abel.page.goto('/jobs/applicants')
  await expect(abel.page.getByText('You have not posted a job yet.')).toBeVisible()
  await abel.page.goto('/messages')
  await expect(abel.page.getByRole('region', { name: 'Conversation with Edna' })).toBeVisible()
  await closeAll(abel, edna)
})

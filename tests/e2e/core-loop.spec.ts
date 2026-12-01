import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import bcrypt from 'bcryptjs'
import { randomUUID } from 'crypto'
import { expect, test, type Page } from '@playwright/test'
import { signSession } from '../../lib/session'

const databaseUrl = process.env.E2E_DATABASE_URL
if (!databaseUrl) {
  throw new Error('E2E_DATABASE_URL is required.')
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: databaseUrl,
    ssl: { rejectUnauthorized: false },
    max: 1,
  }),
})

const runId = randomUUID()
const candidateEmail = `candidate-${runId}@example.test`
const recruiterEmail = `recruiter-${runId}@example.test`
const adminEmail = `admin-${runId}@example.test`
const password = 'E2E-test-password-2026'
let candidateId = ''
let recruiterId = ''
let adminId = ''
let jobId = ''
let applicationId = ''

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  await prisma.rateLimit.deleteMany()

  const hashedPassword = await bcrypt.hash(password, 10)
  const [recruiter, admin] = await Promise.all([
    prisma.user.create({
      data: { email: recruiterEmail, password: hashedPassword, role: 'recruiter' },
    }),
    prisma.user.create({
      data: { email: adminEmail, password: hashedPassword, role: 'admin' },
    }),
  ])
  recruiterId = recruiter.id
  adminId = admin.id

  await prisma.roles.createMany({
    data: [
      { user_id: recruiter.id, role: 'recruiter' },
      { user_id: admin.id, role: 'admin' },
    ],
  })

  const job = await prisma.job.create({
    data: {
      title: `Playwright Engineer ${runId}`,
      company: 'Playwright Test Company',
      location: 'Remote',
      type: 'Full-time',
      description: 'End-to-end test job',
      recruiterId: recruiter.id,
      status: 'published',
    },
  })
  jobId = job.id
})

test.afterAll(async () => {
  try {
    if (jobId) {
      const applications = await prisma.application.findMany({
        where: { jobId },
        select: { id: true },
      })
      const applicationIds = applications.map((application) => application.id)

      if (applicationIds.length) {
        await prisma.screeningResponse.deleteMany({
          where: { applicationId: { in: applicationIds } },
        })
        await prisma.invoice.deleteMany({
          where: { applicationId: { in: applicationIds } },
        })
        await prisma.application.deleteMany({
          where: { id: { in: applicationIds } },
        })
      }

      await prisma.interview.deleteMany({ where: { jobId } })
      await prisma.job.deleteMany({ where: { id: jobId } })
    }

    const candidate = candidateId
      ? null
      : await prisma.user.findUnique({ where: { email: candidateEmail }, select: { id: true } })
    const userIds = [candidateId || candidate?.id, recruiterId, adminId].filter(
      (userId): userId is string => Boolean(userId)
    )
    if (userIds.length) {
      await prisma.candidateProfile.deleteMany({ where: { userId: { in: userIds } } })
      await prisma.notification.deleteMany({ where: { userId: { in: userIds } } })
      await prisma.savedJob.deleteMany({ where: { userId: { in: userIds } } })
      await prisma.subscription.deleteMany({ where: { userId: { in: userIds } } })
      await prisma.passwordResetToken.deleteMany({ where: { userId: { in: userIds } } })
      await prisma.roles.deleteMany({ where: { user_id: { in: userIds } } })
      await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    }
    await prisma.rateLimit.deleteMany()
  } finally {
    await prisma.$disconnect()
  }
})

async function authenticateAs(page: Page, userId: string) {
  const baseURL = test.info().project.use.baseURL
  if (typeof baseURL !== 'string') throw new Error('Playwright baseURL is not configured.')

  await page.context().addCookies([{
    name: 'userId',
    value: signSession(userId),
    url: baseURL,
    httpOnly: true,
    sameSite: 'Lax',
  }])
  await page.goto('/')
}

async function requestJson(page: Page, path: string, method: string, body?: unknown) {
  return page.evaluate(async ({ path, method, body }) => {
    const response = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: response.status, data: await response.json() }
  }, { path, method, body })
}

test('signup creates a candidate account and exposes profile privacy actions', async ({ page }) => {
  await page.goto('/sign-up')
  await page.getByRole('button', { name: "I'm a candidate" }).click()
  await page.locator('input[type="email"]').fill(candidateEmail)
  await page.locator('input[type="password"]').nth(0).fill(password)
  await page.locator('input[type="password"]').nth(1).fill(password)
  await page.getByRole('button', { name: 'Create Account' }).click()
  await expect(page).toHaveURL(/\/$/)

  const user = await prisma.user.findUnique({ where: { email: candidateEmail } })
  expect(user).not.toBeNull()
  candidateId = user!.id

  await page.goto('/account/profile')
  await expect(page.getByRole('heading', { name: 'Privacy and account' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Export my data' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Delete my account' })).toBeVisible()
})

test('a signed-in candidate applies and can export their application data', async ({ page }) => {
  await authenticateAs(page, candidateId)

  const result = await requestJson(page, '/api/apply', 'POST', {
    jobId,
    formData: { fullName: 'E2E Candidate', coverLetter: 'Interested in the role.' },
  })
  expect(result.status).toBe(200)
  expect(result.data.success).toBe(true)
  applicationId = result.data.applicationId

  const exported = await requestJson(page, '/api/account/data', 'GET')
  expect(exported.status).toBe(200)
  expect(exported.data.user.email).toBe(candidateEmail)
  expect(exported.data.applications).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: applicationId, jobId })])
  )
})

test('the recruiter can request a hire for the application', async ({ page }) => {
  await authenticateAs(page, recruiterId)

  const result = await requestJson(page, '/api/hire-request', 'POST', {
    jobId,
    candidateId,
    planType: 'flat',
  })
  expect(result.status).toBe(200)
  expect(result.data.applicationId).toBe(applicationId)

  const application = await prisma.application.findUnique({ where: { id: applicationId } })
  expect(application?.status).toBe('hire_pending')
})

test('admin approval creates a visible invoice and account deletion anonymizes retained records', async ({ page }) => {
  await authenticateAs(page, adminId)

  const approval = await requestJson(page, '/api/hire-approve', 'POST', {
    applicationId,
    planType: 'flat',
    baseAmount: 500,
  })
  expect(approval.status).toBe(200)
  expect(approval.data.invoiceId).toBeTruthy()

  await authenticateAs(page, recruiterId)
  const invoiceResponse = await requestJson(
    page,
    `/api/invoice?id=${encodeURIComponent(approval.data.invoiceId)}`,
    'GET'
  )
  expect(invoiceResponse.status).toBe(200)
  expect(invoiceResponse.data.invoice.status).toBe('pending')

  await authenticateAs(page, candidateId)
  const rejectedDeletion = await requestJson(page, '/api/account/data', 'DELETE', {
    currentPassword: 'wrong-password',
  })
  expect(rejectedDeletion.status).toBe(403)

  const deletion = await requestJson(page, '/api/account/data', 'DELETE', {
    currentPassword: password,
  })
  expect(deletion.status).toBe(200)

  const unauthorizedExport = await requestJson(page, '/api/account/data', 'GET')
  expect(unauthorizedExport.status).toBe(401)

  const [deletedUser, anonymizedApplication, retainedInvoice] = await Promise.all([
    prisma.user.findUnique({ where: { id: candidateId } }),
    prisma.application.findUnique({ where: { id: applicationId } }),
    prisma.invoice.findUnique({ where: { id: approval.data.invoiceId } }),
  ])
  expect(deletedUser?.role).toBe('deleted')
  expect(deletedUser?.email).toMatch(/@deleted\.invalid$/)
  expect(anonymizedApplication?.userId).toMatch(/^deleted-/)
  expect(anonymizedApplication?.coverLetter).toBeNull()
  expect(retainedInvoice).not.toBeNull()
})

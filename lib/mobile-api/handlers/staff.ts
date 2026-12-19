import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { notFound } from '../errors'
import {
  ADMIN,
  COMPANY,
  authRoute,
  enforceLimit,
  HOUR_MS,
  ok,
  pageMeta,
  query,
  queryEnum,
  readJson,
  readPagination,
} from '../http'
import { Fields, isValidId } from '../validate'
import type { AuthUser } from '../auth'
import {
  APPLICATION_STATUSES,
  INTERVIEW_STATUSES,
  INVOICE_STATUSES,
  SCREENING_STATUSES,
} from '../constants'
import { candidateNameFrom, invoiceDto } from '../serializers'
import { freshCvUrl } from '../storage'
import { interviewIcs } from '../ics'
import {
  companyJobIds,
  loadApplicationForStaff,
  loadInterviewForStaff,
  loadInvoiceForStaff,
  type InvoiceWithApp,
} from '../services/scope'
import {
  rejectApplication,
  requestInterview,
  serializeStaffApplication,
  serializeStaffApplications,
} from '../services/applications'
import {
  cancelInterview,
  completeInterview,
  ianaZone,
  panelCandidates,
  requestInterviewCompletion,
  scheduleInterview,
  serializeStaffInterviews,
} from '../services/interviews'
import { paymentInstructions } from '../services/invoices'

/**
 * Route handlers shared by /company/* (recruiters, scoped to their own jobs)
 * and /admin/* (admins and super admins, everything). Each factory returns a
 * Next.js route handler for one audience.
 */

export type Audience = 'company' | 'admin'
const rolesFor = (audience: Audience) => (audience === 'admin' ? ADMIN : COMPANY)
type IdParams = { id: string }

/** Company scope: jobs the company owns, optionally narrowed to one of them (?jobId=). */
async function jobScope(user: AuthUser, audience: Audience, jobId: string | null): Promise<Prisma.StringFilter | string | undefined> {
  if (jobId && !isValidId(jobId)) throw notFound('Job')
  if (audience === 'admin') return jobId || undefined
  const ids = await companyJobIds(user.id)
  if (jobId) {
    if (!ids.includes(jobId)) throw notFound('Job')
    return jobId
  }
  return { in: ids }
}

// ── Applications ────────────────────────────────────────────────────────────

/**
 * GET .../applications?jobId=&status=&screeningStatus=&candidateId=&page=&pageSize=
 * Newest first. Each item has `actions` telling the app which buttons to show.
 */
export function listApplications(audience: Audience) {
  return authRoute(rolesFor(audience), async ({ req, user }) => {
    const { page, pageSize, skip, take } = readPagination(req)
    const q = query(req)
    const status = queryEnum(req, 'status', APPLICATION_STATUSES)
    const screeningStatus = audience === 'admin' ? queryEnum(req, 'screeningStatus', SCREENING_STATUSES) : undefined
    const candidateId = q.get('candidateId')

    const where: Prisma.ApplicationWhereInput = {
      jobId: await jobScope(user, audience, q.get('jobId')),
      ...(status ? { status } : {}),
      ...(screeningStatus ? { screeningStatus } : {}),
      ...(candidateId && isValidId(candidateId) ? { userId: candidateId } : {}),
    }
    const [apps, total] = await Promise.all([
      prisma.application.findMany({ where, orderBy: { appliedAt: 'desc' }, include: { job: true }, skip, take }),
      prisma.application.count({ where }),
    ])
    return ok(await serializeStaffApplications(apps, audience), { meta: pageMeta(page, pageSize, total) })
  })
}

/** GET .../applications/{id} — full application with answers, interview, invoice and actions. */
export function getApplication(audience: Audience) {
  return authRoute<IdParams>(rolesFor(audience), async ({ params, user }) => {
    const app = await loadApplicationForStaff(user, params.id)
    return ok(await serializeStaffApplication(app, audience))
  })
}

/** GET .../applications/{id}/cv — a fresh link (valid 1 hour) to the CV sent with the application. */
export function getApplicationCv(audience: Audience) {
  return authRoute<IdParams>(rolesFor(audience), async ({ params, user }) => {
    const app = await loadApplicationForStaff(user, params.id)
    const link = await freshCvUrl(app.cv_url)
    if (!link) throw notFound('CV')
    return ok({ url: link.url, expiresIn: link.expiresIn })
  })
}

/**
 * POST .../applications/{id}/request-interview   body: { "attend": true }
 * Creates the interview request (status "pending") and shortlists the
 * application. `attend` = the company wants to sit in on the interview.
 */
export function requestApplicationInterview(audience: Audience) {
  return authRoute<IdParams>(rolesFor(audience), async ({ req, params, user }) => {
    const app = await loadApplicationForStaff(user, params.id)
    const f = new Fields(await readJson(req))
    const attend = f.boolean('attend') ?? false
    f.assert()
    const interview = await requestInterview(user, app, { attend })
    const fresh = await loadApplicationForStaff(user, app.id)
    return ok({ application: await serializeStaffApplication(fresh, audience), interviewId: interview.id })
  })
}

/** POST .../applications/{id}/reject   body: { "reason": "at least 10 characters" } */
export function rejectApplicationRoute(audience: Audience) {
  return authRoute<IdParams>(rolesFor(audience), async ({ req, params, user }) => {
    const app = await loadApplicationForStaff(user, params.id)
    const f = new Fields(await readJson(req))
    const reason = f.string('reason', { required: true, min: 10, max: 2000, multiline: true, label: 'Reason' })
    f.assert()
    await rejectApplication(app, reason!)
    const fresh = await loadApplicationForStaff(user, app.id)
    return ok(await serializeStaffApplication(fresh, audience))
  })
}

// ── Interviews ──────────────────────────────────────────────────────────────

/**
 * GET .../interviews?status=&upcoming=true&mine=true&stale=true&jobId=&page=&pageSize=
 *   upcoming: scheduled in the future, soonest first
 *   mine:     you are on the panel or you requested it
 *   stale:    scheduled more than 24 h ago and not marked complete (admins)
 */
export function listInterviews(audience: Audience) {
  return authRoute(rolesFor(audience), async ({ req, user }) => {
    const { page, pageSize, skip, take } = readPagination(req)
    const q = query(req)
    const status = queryEnum(req, 'status', INTERVIEW_STATUSES)
    const upcoming = q.get('upcoming') === 'true'
    const stale = q.get('stale') === 'true'
    const mine = q.get('mine') === 'true'

    const and: Prisma.InterviewWhereInput[] = [{ jobId: await jobScope(user, audience, q.get('jobId')) }]
    if (status) and.push({ status })
    if (upcoming) and.push({ status: 'scheduled', scheduledDate: { gt: new Date() } })
    if (stale) and.push({ status: 'scheduled', scheduledDate: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } })
    if (mine) and.push({ OR: [{ requestedByUserId: user.id }, { interviewers: { array_contains: [user.id] } }] })
    const where: Prisma.InterviewWhereInput = { AND: and }

    const [rows, total] = await Promise.all([
      prisma.interview.findMany({
        where,
        include: { job: true },
        orderBy: upcoming ? { scheduledDate: 'asc' } : { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.interview.count({ where }),
    ])
    return ok(await serializeStaffInterviews(rows, user, audience), { meta: pageMeta(page, pageSize, total) })
  })
}

/** GET .../interviews/{id} — includes `permissions` (which buttons to show). */
export function getInterview(audience: Audience) {
  return authRoute<IdParams>(rolesFor(audience), async ({ params, user }) => {
    const interview = await loadInterviewForStaff(user, params.id)
    const [dto] = await serializeStaffInterviews([interview], user, audience)
    return ok(dto)
  })
}

/**
 * POST .../interviews/{id}/schedule
 * body: {
 *   "scheduledAt": "2026-12-20T15:00:00Z",   exact time (ISO 8601 with Z or an offset)
 *   "timeZone": "EST",                       a value from GET /config interviews.timeZones, or an IANA name
 *   "videoLink": "https://meet.google.com/...",
 *   "interviewerIds": ["userId", ...],       at least one, from GET .../team-members
 *   "notesForPanel": "optional", "notesForCandidate": "optional"
 * }
 * Also used to reschedule. Admins always; companies only with scheduling permission.
 */
export function scheduleInterviewRoute(audience: Audience) {
  return authRoute<IdParams>(rolesFor(audience), async ({ req, params, user }) => {
    await enforceLimit(`mobile-interview-schedule:${user.id}`, 30, HOUR_MS, 'Too many scheduling requests.')
    const interview = await loadInterviewForStaff(user, params.id)
    const f = new Fields(await readJson(req))
    const scheduledAt = f.date('scheduledAt', { required: true, future: true, label: 'Scheduled time' })
    const timeZone = f.string('timeZone', { max: 64, label: 'Time zone' }) ?? 'UTC'
    const videoLink = f.url('videoLink', { required: true, label: 'Video link' })
    const ids = f.stringList('interviewerIds', { required: true, maxItems: 20, maxItemLength: 64, label: 'Interview panel' })
    const notesForPanel = f.string('notesForPanel', { max: 2000, multiline: true, label: 'Notes for client / panel' })
    const notesForCandidate = f.string('notesForCandidate', { max: 2000, multiline: true, label: 'Notes for candidate' })
    if (timeZone && !ianaZone(timeZone)) f.fail('timeZone', 'Use one of the time zones from GET /config, or an IANA name like "Asia/Karachi".')
    f.assert()

    const updated = await scheduleInterview(user, interview, {
      scheduledAt: scheduledAt!,
      timeZone,
      videoLink: videoLink!,
      interviewerIds: ids!,
      notesForPanel: notesForPanel ?? null,
      notesForCandidate: notesForCandidate ?? null,
    })
    const [dto] = await serializeStaffInterviews([updated], user, audience)
    return ok(dto)
  })
}

/** POST .../interviews/{id}/complete — marks it completed (unlocks "Request Hire"). */
export function completeInterviewRoute(audience: Audience) {
  return authRoute<IdParams>(rolesFor(audience), async ({ params, user }) => {
    const interview = await loadInterviewForStaff(user, params.id)
    const updated = await completeInterview(user, interview)
    const [dto] = await serializeStaffInterviews([updated], user, audience)
    return ok(dto)
  })
}

/** POST .../interviews/{id}/request-completion — "Mark as done": asks an admin to confirm. */
export function requestCompletionRoute(audience: Audience) {
  return authRoute<IdParams>(rolesFor(audience), async ({ params, user }) => {
    const interview = await loadInterviewForStaff(user, params.id)
    const updated = await requestInterviewCompletion(interview)
    const [dto] = await serializeStaffInterviews([updated], user, audience)
    return ok(dto)
  })
}

/** POST .../interviews/{id}/cancel — admins, or whoever requested the interview. */
export function cancelInterviewRoute(audience: Audience) {
  return authRoute<IdParams>(rolesFor(audience), async ({ params, user }) => {
    const interview = await loadInterviewForStaff(user, params.id)
    const updated = await cancelInterview(user, interview)
    const [dto] = await serializeStaffInterviews([updated], user, audience)
    return ok(dto)
  })
}

/** GET .../interviews/{id}/calendar.ics — "Add to calendar" for panel members and requesters. */
export function interviewCalendarRoute(audience: Audience) {
  return authRoute<IdParams>(rolesFor(audience), async ({ params, user }) => {
    const interview = await loadInterviewForStaff(user, params.id)
    return interviewIcs(interview, interview.clientNotes)
  })
}

/**
 * GET .../team-members — people who can be put on an interview panel:
 * admins see admins and companies; a company sees admins and itself.
 */
export function listPanelMembers(audience: Audience) {
  return authRoute(rolesFor(audience), async ({ user }) => ok(await panelCandidates(user)))
}

// ── Invoices ────────────────────────────────────────────────────────────────

async function invoiceRelated(invoices: InvoiceWithApp[]) {
  const clientIds = [...new Set(invoices.map(i => i.clientId))]
  const candidateIds = [...new Set(invoices.map(i => i.application.userId))]
  const [users, profiles] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: [...clientIds, ...candidateIds] } }, select: { id: true, email: true } }),
    prisma.candidateProfile.findMany({ where: { userId: { in: candidateIds } }, select: { userId: true, fullName: true } }),
  ])
  const emailBy = new Map(users.map(u => [u.id, u.email]))
  const profileBy = new Map(profiles.map(p => [p.userId, p]))
  return (inv: InvoiceWithApp) =>
    invoiceDto(inv, {
      clientEmail: emailBy.get(inv.clientId) ?? null,
      candidateName: candidateNameFrom(profileBy.get(inv.application.userId), inv.application.formData, emailBy.get(inv.application.userId)),
    })
}

/**
 * GET .../invoices?status=pending|paid|cancelled&page=&pageSize=
 * meta.summary has counts and totals per status (for the tabs on the website).
 */
export function listInvoices(audience: Audience) {
  return authRoute(rolesFor(audience), async ({ req, user }) => {
    const { page, pageSize, skip, take } = readPagination(req)
    const status = queryEnum(req, 'status', INVOICE_STATUSES)
    const scope: Prisma.InvoiceWhereInput = audience === 'admin' ? {} : { clientId: user.id }
    const where: Prisma.InvoiceWhereInput = { ...scope, ...(status ? { status } : {}) }

    const [rows, total, groups] = await Promise.all([
      prisma.invoice.findMany({
        where,
        include: { application: { include: { job: true } } },
        orderBy: status === 'pending' ? { dueAt: 'asc' } : { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.invoice.count({ where }),
      prisma.invoice.groupBy({ by: ['status'], where: scope, _count: { _all: true }, _sum: { amount: true } }),
    ])
    const toDto = await invoiceRelated(rows)
    const summary = Object.fromEntries(
      INVOICE_STATUSES.map(s => {
        const g = groups.find(x => x.status === s)
        return [s, { count: g?._count._all ?? 0, totalAmount: g?._sum.amount ?? 0 }]
      })
    )
    const overdue = await prisma.invoice.count({ where: { ...scope, status: 'pending', dueAt: { lt: new Date() } } })
    return ok(rows.map(toDto), { meta: { ...pageMeta(page, pageSize, total), summary: { ...summary, overdue } } })
  })
}

/** GET .../invoices/{id} — with the payment details (PayPal.me, bank transfer, PayPal checkout). */
export function getInvoice(audience: Audience) {
  return authRoute<IdParams>(rolesFor(audience), async ({ params, user }) => {
    const invoice = await loadInvoiceForStaff(user, params.id)
    const toDto = await invoiceRelated([invoice])
    return ok({
      ...toDto(invoice),
      paymentInstructions: invoice.status === 'pending' ? paymentInstructions(invoice.amount) : null,
    })
  })
}

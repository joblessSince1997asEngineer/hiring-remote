import type { Job, Prisma } from '@prisma/client'
import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { sendEmail } from '@/lib/email-send'
import { conflict, invalidState, notFound, validationError } from '../errors'
import type { AuthUser } from '../auth'
import { query, queryEnum } from '../http'
import { isValidId } from '../validate'
import {
  APPLICATION_DEPARTMENTS,
  APPLICATION_FORM_FIELDS,
  APPLICATION_FORM_LEGACY_KEYS,
  HR_EMAIL,
  JOB_CATEGORIES,
  JOB_SORTS,
  JOB_TYPES,
  JOB_TYPE_FILTERS,
  REMOTE_TYPES,
  REMOTE_WORK_OPTIONS,
  SENIORITY_LEVELS,
  siteUrl,
} from '../constants'
import { notifyAdmins, notifyUsers } from '../notify'
import { escapeHtml } from '../html'
import { cvDisplayName } from '../storage'
import { Fields } from '../validate'

const DAY_MS = 24 * 60 * 60 * 1000

/** Filters of the public job board (same as the website's Browse Jobs page, plus a few extras). */
export function readJobFilters(req: NextRequest): Prisma.JobWhereInput {
  const q = query(req)
  const and: Prisma.JobWhereInput[] = []

  const search = (q.get('q') || '').trim().slice(0, 100)
  if (search) {
    and.push({
      OR: [
        { title: { contains: search, mode: 'insensitive' } },
        { company: { contains: search, mode: 'insensitive' } },
        { skills: { has: search } },
      ],
    })
  }

  // "region" matches the website's Region dropdown (exact location); "location" is a free-text match.
  const region = (q.get('region') || '').trim()
  if (region) and.push({ location: region })
  const location = (q.get('location') || '').trim().slice(0, 100)
  if (location) and.push({ location: { contains: location, mode: 'insensitive' } })

  const typeValues = q.getAll('type').flatMap(t => t.split(',')).map(t => t.trim()).filter(Boolean)
  if (typeValues.length) {
    const allowed = new Set<string>([...JOB_TYPES, ...JOB_TYPE_FILTERS])
    const bad = typeValues.filter(t => !allowed.has(t))
    if (bad.length) throw validationError({ type: `Unknown job type: ${bad.join(', ')}` }, 'Invalid "type" filter.')
    and.push({ type: { in: typeValues } })
  }

  const category = queryEnum(req, 'category', JOB_CATEGORIES)
  if (category) and.push({ category })
  const seniority = queryEnum(req, 'seniority', SENIORITY_LEVELS.map(s => s.value))
  if (seniority) and.push({ seniority })
  const remoteType = queryEnum(req, 'remoteType', REMOTE_TYPES.map(r => r.value))
  if (remoteType) and.push({ remoteType })

  return and.length ? { AND: and } : {}
}

export function readJobSort(req: NextRequest): Prisma.JobOrderByWithRelationInput[] {
  const sort = queryEnum(req, 'sort', JOB_SORTS.map(s => s.value)) ?? 'newest'
  if (sort === 'salary-desc') return [{ salaryMax: { sort: 'desc', nulls: 'last' } }, { postedAt: 'desc' }]
  if (sort === 'salary-asc') return [{ salaryMin: { sort: 'asc', nulls: 'last' } }, { postedAt: 'desc' }]
  return [{ postedAt: 'desc' }]
}

/** For a signed-in candidate: which of these jobs are saved / already applied to. */
export async function candidateJobFlags(user: AuthUser | null, jobIds: string[]) {
  const saved = new Set<string>()
  const applied = new Map<string, string>()
  if (!user?.isCandidate || jobIds.length === 0) return { saved, applied }
  const [savedRows, appRows] = await Promise.all([
    prisma.savedJob.findMany({ where: { userId: user.id, jobId: { in: jobIds } }, select: { jobId: true } }),
    prisma.application.findMany({ where: { userId: user.id, jobId: { in: jobIds } }, select: { id: true, jobId: true } }),
  ])
  for (const r of savedRows) saved.add(r.jobId)
  for (const r of appRows) applied.set(r.jobId, r.id)
  return { saved, applied }
}

/**
 * A job as seen from the public job board: published jobs for everyone; jobs in
 * other states only for admins, the owning company, or a candidate who applied.
 */
export async function loadVisibleJob(user: AuthUser | null, jobId: string): Promise<Job> {
  if (!isValidId(jobId)) throw notFound('Job')
  const job = await prisma.job.findUnique({ where: { id: jobId } })
  if (!job) throw notFound('Job')
  if (job.status === 'published') return job
  if (user && (user.isAdmin || job.recruiterId === user.id)) return job
  if (user?.isCandidate) {
    const applied = await prisma.application.findFirst({ where: { jobId, userId: user.id }, select: { id: true } })
    if (applied) return job
  }
  throw notFound('Job')
}

export const isDeadlinePassed = (job: Pick<Job, 'applicationDeadline'>) =>
  !!job.applicationDeadline && new Date(job.applicationDeadline).getTime() + DAY_MS < Date.now()

// ── Applying ────────────────────────────────────────────────────────────────

const TEXT_FIELDS = APPLICATION_FORM_FIELDS.filter(f => !['cvUrl', 'declarationConfirm'].includes(f.key))

/**
 * Reads the answers of the website's application form. Keys, labels, options
 * and required fields are listed in GET /config -> applications.form.
 */
export function readApplicationAnswers(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError({ answers: 'answers must be an object with the application form fields.' })
  }
  const body = raw as Record<string, unknown>
  const f = new Fields(body)
  const answers: Record<string, string> = {}

  for (const field of TEXT_FIELDS) {
    const opts = { required: field.required, label: field.label.replace(/[.?]$/, ''), max: field.maxLength ?? 5000 }
    let value: string | null | undefined
    if (field.type === 'email') value = f.email(field.key, opts)
    else if (field.type === 'url') value = f.url(field.key, opts)
    else if (field.key === 'preferredDept') value = f.oneOf(field.key, APPLICATION_DEPARTMENTS, opts)
    else if (field.key === 'remoteWork') value = f.oneOf(field.key, REMOTE_WORK_OPTIONS, opts)
    else value = f.string(field.key, { ...opts, multiline: field.type === 'textarea' })
    if (value) answers[field.key] = value
  }
  // Older questions the website still stores (hidden on the current form).
  for (const key of APPLICATION_FORM_LEGACY_KEYS) {
    const value = f.string(key, { max: 5000, multiline: true })
    if (value) answers[key] = value
  }

  if (f.boolean('declarationConfirm', { label: 'Declaration' }) !== true) {
    f.fail('declarationConfirm', 'Please confirm the declaration before submitting.')
  }
  f.assert()
  return answers
}

/** Website: POST /api/apply. Same notifications and emails. */
export async function applyToJob(
  user: AuthUser,
  job: Job,
  input: { answers: Record<string, string>; coverLetter: string | null; attachCv: boolean }
) {
  if (job.status !== 'published') throw invalidState('This job is no longer accepting applications.')
  if (isDeadlinePassed(job)) throw invalidState('The application deadline for this job has passed.')

  const profile = await prisma.candidateProfile.findUnique({ where: { userId: user.id } })
  const cvUrl = input.attachCv ? profile?.cvUrl ?? null : null

  // Stored in the same shape as the website's form so the website dashboard shows it unchanged.
  const formData: Record<string, string> = {
    ...input.answers,
    cv_url: cvUrl ?? '',
    cvFileName: cvUrl ? cvDisplayName(cvUrl) ?? 'Using CV from your profile' : '',
    declarationConfirm: 'Yes',
  }

  const application = await prisma.$transaction(async tx => {
    // Serialise concurrent submissions of the same candidate for the same job (double taps).
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`mobile-apply:${job.id}:${user.id}`}))`
    const existing = await tx.application.findFirst({ where: { jobId: job.id, userId: user.id }, select: { id: true } })
    if (existing) {
      throw conflict('You have already applied to this job.', { applicationId: existing.id })
    }
    return tx.application.create({
      data: {
        jobId: job.id,
        userId: user.id,
        coverLetter: input.coverLetter ?? '',
        cv_url: cvUrl,
        formData,
        status: 'pending',
        source: 'self_applied',
      },
    })
  })

  // Same as the website: fill the profile name from the form when it is empty.
  const fullName = input.answers.fullName
  if (profile && !profile.fullName && fullName) {
    await prisma.candidateProfile.update({ where: { userId: user.id }, data: { fullName } })
  } else if (!profile && fullName) {
    await prisma.candidateProfile.create({ data: { userId: user.id, fullName } })
  }

  const candidateName = profile?.fullName || fullName || user.email.split('@')[0] || 'Candidate'
  const candidateEmail = user.email

  await notifyAdmins({
    type: 'application_received',
    title: 'New application received',
    message: `${candidateName} applied for ${job.title}.`,
    link: '/dashboard/applications',
  })

  if (job.recruiterId) {
    const ownerRole = await prisma.roles.findUnique({ where: { user_id: job.recruiterId } })
    if (ownerRole?.role === 'recruiter') {
      await notifyUsers([job.recruiterId], {
        type: 'application_received',
        title: 'New applicant for your job',
        message: `${candidateName} applied for ${job.title}.`,
        link: '/dashboard/applications',
      })
    }
  }

  await sendEmail({
    to: HR_EMAIL,
    subject: `New Application — ${job.title}`,
    title: 'New Application Received',
    greeting: 'Hi team,',
    body: `A new candidate has applied for <strong>${escapeHtml(job.title)}</strong> at ${escapeHtml(job.company)}.`,
    infoRows: [
      { label: 'Candidate', value: escapeHtml(candidateName), highlight: true },
      { label: 'Email', value: escapeHtml(candidateEmail || 'N/A') },
      { label: 'Role', value: escapeHtml(job.title) },
      { label: 'Company', value: escapeHtml(job.company) },
    ],
    buttonText: 'View Application',
    buttonUrl: `${siteUrl()}/dashboard/applications`,
  })

  await sendEmail({
    to: candidateEmail,
    subject: `Application received — ${job.title}`,
    title: 'Application Received',
    greeting: `Dear ${escapeHtml(candidateName)},`,
    body: `Thank you for applying for the <strong>${escapeHtml(job.title)}</strong> position at ${escapeHtml(job.company)}. We have received your application and our team will review it shortly.`,
    infoRows: [
      { label: 'Role', value: escapeHtml(job.title) },
      { label: 'Company', value: escapeHtml(job.company) },
      { label: 'Applied On', value: new Date().toLocaleDateString(), highlight: true },
    ],
    footer: "We'll be in touch if your profile matches what we're looking for. In the meantime, feel free to explore other opportunities on our platform.",
    buttonText: 'Browse More Jobs',
    buttonUrl: `${siteUrl()}/jobs`,
  })

  return application
}

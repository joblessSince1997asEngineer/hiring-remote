import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { conflict, forbidden, invalidState, notFound, validationError } from '../errors'
import type { AuthUser } from '../auth'
import { isDeletedAccount, normalizeRole } from '../auth'
import { Fields, isValidId } from '../validate'
import {
  CURRENCIES,
  JOB_CATEGORIES,
  JOB_STATUSES,
  JOB_TYPES,
  REMOTE_TYPES,
  SALARY_PERIODS,
  SENIORITY_LEVELS,
  type StoredRole,
} from '../constants'

const values = <T extends { value: string }>(list: readonly T[]) => list.map(x => x.value)

// ── Jobs ────────────────────────────────────────────────────────────────────

/**
 * Fields of the website's "Post a Job" form. On create the required fields
 * match the form; on update every field is optional (send only what changes).
 */
export async function readJobInput(body: Record<string, unknown>, mode: 'create' | 'update') {
  const req = mode === 'create'
  const f = new Fields(body)
  const data = {
    ownerId: f.string('ownerId', { required: req, max: 64, label: 'This job belongs to' }),
    title: f.string('title', { required: req, max: 200, label: 'Job title' }),
    company: f.string('company', { required: req, max: 200, label: 'Company' }),
    category: f.oneOf('category', JOB_CATEGORIES, { label: 'Department / Category' }),
    seniority: f.oneOf('seniority', values(SENIORITY_LEVELS), { required: req, label: 'Seniority level' }),
    type: f.oneOf('type', JOB_TYPES, { required: req, label: 'Job type' }),
    remoteType: f.oneOf('remoteType', values(REMOTE_TYPES), { required: req, label: 'Work mode' }),
    location: f.string('location', { required: req, max: 200, label: 'Location' }),
    currency: f.oneOf('currency', values(CURRENCIES), { label: 'Currency' }),
    salaryPeriod: f.oneOf('salaryPeriod', values(SALARY_PERIODS), { label: 'Salary period' }),
    salaryMin: f.int('salaryMin', { required: req, min: 0, max: 100_000_000, label: 'Minimum salary' }),
    salaryMax: f.int('salaryMax', { required: req, min: 0, max: 100_000_000, label: 'Maximum salary' }),
    description: f.string('description', { required: req, max: 5000, multiline: true, label: 'Summary' }),
    responsibilities: f.string('responsibilities', { max: 10000, multiline: true, label: 'Responsibilities' }),
    requirements: f.string('requirements', { max: 10000, multiline: true, label: 'Requirements' }),
    niceToHave: f.string('niceToHave', { max: 10000, multiline: true, label: 'Nice to have' }),
    skills: f.stringList('skills', { maxItems: 30, maxItemLength: 60, label: 'Skills' }),
    applicationDeadline: f.date('applicationDeadline', { label: 'Application deadline' }),
    /** Update only: "closed" takes the job off the public list and stops new applications. */
    status: req ? undefined : f.oneOf('status', JOB_STATUSES, { label: 'Status' }),
  }
  if (data.salaryMin != null && data.salaryMax != null && data.salaryMin > data.salaryMax) {
    f.fail('salaryMax', 'Maximum salary must be greater than or equal to the minimum.')
  }
  if (!req && Object.values(data).every(v => v === undefined)) {
    f.fail('body', 'Send at least one field to change.')
  }
  f.assert()

  if (data.ownerId) {
    // Same rule as the website: every job belongs to a company (recruiter) account.
    if (!isValidId(data.ownerId) || !(await isCompanyAccount(data.ownerId))) {
      throw validationError({ ownerId: 'Choose a company account (see GET /admin/companies).' })
    }
  }
  return data
}

export async function isCompanyAccount(userId: string): Promise<boolean> {
  const [user, role] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true } }),
    prisma.roles.findUnique({ where: { user_id: userId } }),
  ])
  return !!user && role?.role === 'recruiter' && user.role !== 'deleted'
}

type JobInput = Awaited<ReturnType<typeof readJobInput>>

export function jobCreateData(input: JobInput): Prisma.JobUncheckedCreateInput {
  return {
    title: input.title!,
    company: input.company!,
    location: input.location!,
    type: input.type!,
    category: input.category ?? null,
    salaryMin: input.salaryMin ?? 0,
    salaryMax: input.salaryMax ?? 0,
    description: input.description!,
    recruiterId: input.ownerId!,
    seniority: input.seniority ?? null,
    remoteType: input.remoteType ?? null,
    currency: input.currency ?? 'USD',
    salaryPeriod: input.salaryPeriod ?? 'year',
    skills: input.skills ?? [],
    responsibilities: input.responsibilities ?? null,
    requirements: input.requirements ?? null,
    niceToHave: input.niceToHave ?? null,
    applicationDeadline: input.applicationDeadline ?? null,
    status: 'published',
  }
}

export function jobUpdateData(input: JobInput): Prisma.JobUncheckedUpdateInput {
  const data: Prisma.JobUncheckedUpdateInput = {}
  if (input.ownerId !== undefined && input.ownerId !== null) data.recruiterId = input.ownerId
  if (input.title) data.title = input.title
  if (input.company) data.company = input.company
  if (input.location) data.location = input.location
  if (input.type) data.type = input.type
  if (input.description) data.description = input.description
  if (input.category !== undefined) data.category = input.category
  if (input.seniority !== undefined) data.seniority = input.seniority
  if (input.remoteType !== undefined) data.remoteType = input.remoteType
  if (input.currency) data.currency = input.currency
  if (input.salaryPeriod) data.salaryPeriod = input.salaryPeriod
  if (input.salaryMin !== undefined) data.salaryMin = input.salaryMin ?? 0
  if (input.salaryMax !== undefined) data.salaryMax = input.salaryMax ?? 0
  if (input.skills !== undefined) data.skills = input.skills ?? []
  if (input.responsibilities !== undefined) data.responsibilities = input.responsibilities
  if (input.requirements !== undefined) data.requirements = input.requirements
  if (input.niceToHave !== undefined) data.niceToHave = input.niceToHave
  if (input.applicationDeadline !== undefined) data.applicationDeadline = input.applicationDeadline
  if (input.status) data.status = input.status
  return data
}

// ── Accounts and roles ──────────────────────────────────────────────────────

/** Ids of every account whose role is not "candidate" (Roles table). */
export async function nonCandidateIds(): Promise<string[]> {
  const rows = await prisma.roles.findMany({ where: { role: { not: 'candidate' } }, select: { user_id: true } })
  return rows.map(r => r.user_id)
}

export type RoleChange = { role?: StoredRole; allowRecruiterSchedule?: boolean }

/**
 * Admin: change a user's role or the "allow scheduling" switch (the website's
 * Team screen). Rules:
 *  - you cannot change your own account;
 *  - only a super admin can change a super admin or make someone super admin;
 *  - "allow scheduling" only applies to companies (recruiters).
 * The User.role column is kept in step, because parts of the website list
 * companies from it.
 */
export async function changeUserRole(actor: AuthUser, targetId: string, change: RoleChange) {
  if (!isValidId(targetId)) throw notFound('User')
  if (targetId === actor.id) throw forbidden('You cannot change your own role or permissions.')

  const [target, roleRow] = await Promise.all([
    prisma.user.findUnique({ where: { id: targetId }, select: { id: true, email: true, role: true, createdAt: true } }),
    prisma.roles.findUnique({ where: { user_id: targetId } }),
  ])
  if (!target || isDeletedAccount(target.role, roleRow?.role)) throw notFound('User')

  const current = normalizeRole(roleRow?.role)
  if ((current === 'super_admin' || change.role === 'super_admin') && !actor.isSuperAdmin) {
    throw forbidden('Only a super admin can change super admin accounts.')
  }

  const nextRole = change.role ?? current
  const nextSchedule =
    change.allowRecruiterSchedule !== undefined ? change.allowRecruiterSchedule : roleRow?.allowRecruiterSchedule ?? false
  if (change.allowRecruiterSchedule === true && nextRole !== 'recruiter') {
    throw invalidState('Scheduling permission can only be given to company (recruiter) accounts.')
  }

  await prisma.$transaction([
    prisma.roles.upsert({
      where: { user_id: targetId },
      update: { role: nextRole, allowRecruiterSchedule: nextRole === 'recruiter' ? nextSchedule : false },
      create: { user_id: targetId, role: nextRole, allowRecruiterSchedule: nextRole === 'recruiter' ? nextSchedule : false },
    }),
    prisma.user.update({ where: { id: targetId }, data: { role: nextRole } }),
  ])
  return { ...target, role: nextRole, allowRecruiterSchedule: nextRole === 'recruiter' ? nextSchedule : false }
}

// ── Candidates ──────────────────────────────────────────────────────────────

/**
 * Admin: put a candidate forward for a job (website: /api/assign). Creates an
 * application with source "admin_assigned" and the candidate's CV, or refreshes
 * the CV on an existing one.
 */
export async function assignCandidate(candidateId: string, jobId: string) {
  if (!isValidId(candidateId)) throw notFound('Candidate')
  if (!isValidId(jobId)) throw validationError({ jobId: 'Choose a job.' })

  const [user, roleRow, job] = await Promise.all([
    prisma.user.findUnique({ where: { id: candidateId }, select: { id: true, role: true } }),
    prisma.roles.findUnique({ where: { user_id: candidateId } }),
    prisma.job.findUnique({ where: { id: jobId }, select: { id: true } }),
  ])
  if (!user || isDeletedAccount(user.role, roleRow?.role) || normalizeRole(roleRow?.role) !== 'candidate') {
    throw notFound('Candidate')
  }
  if (!job) throw validationError({ jobId: 'This job does not exist.' })

  const [profile, legacy] = await Promise.all([
    prisma.candidateProfile.findUnique({ where: { userId: candidateId }, select: { cvUrl: true } }),
    prisma.profiles.findUnique({ where: { id: candidateId }, select: { cv_url: true } }).catch(() => null),
  ])
  const cvUrl = profile?.cvUrl || legacy?.cv_url || null

  const existing = await prisma.application.findFirst({ where: { jobId, userId: candidateId } })
  if (existing) {
    const updated = await prisma.application.update({
      where: { id: existing.id },
      data: { cv_url: cvUrl || existing.cv_url },
    })
    return { application: updated, created: false }
  }
  const application = await prisma.application.create({
    data: { jobId, userId: candidateId, status: 'pending', cv_url: cvUrl, source: 'admin_assigned' },
  })
  return { application, created: true }
}

// ── Subscriptions ───────────────────────────────────────────────────────────

export async function createSubscription(input: { userId: string; tier: string; durationDays: number }) {
  if (!(await isCompanyAccount(input.userId))) {
    throw validationError({ userId: 'Choose a company account.' })
  }
  const existing = await prisma.subscription.findUnique({ where: { userId: input.userId } })
  if (existing) throw conflict('This company already has a subscription. Update it instead.', { subscriptionId: existing.id })
  const expiresAt = new Date()
  expiresAt.setDate(expiresAt.getDate() + input.durationDays)
  return prisma.subscription.create({
    data: {
      userId: input.userId,
      tier: input.tier,
      status: 'active',
      expiresAt,
      firstPaymentAmount: 5000,
      renewalAmount: 4000,
    },
  })
}

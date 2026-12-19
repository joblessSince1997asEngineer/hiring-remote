import type {
  Application,
  CandidateProfile,
  Client_Requests,
  ContactMessage,
  Interview,
  Invoice,
  Job,
  Notification,
  ScreeningQuestion,
  Subscription,
  TeamMember,
} from '@prisma/client'
import { getCompanyColor, getCompanyInitials } from '@/lib/company-avatar'
import {
  APPLICATION_FORM_FIELDS,
  APPLICATION_FORM_LEGACY_KEYS,
  APPLICATION_STATUS_LABELS_CANDIDATE,
  APPLICATION_STATUS_LABELS_DASHBOARD,
  CURRENCIES,
  HIRING_REQUEST_STATUS_LABELS,
  INTERVIEW_STATUS_LABELS,
  INTERVIEW_STATUS_LABELS_CANDIDATE,
  ROLE_LABELS,
  SALARY_PERIODS,
  SUBSCRIPTION_TIERS,
  type StoredRole,
} from './constants'
import { cvDisplayName } from './storage'
import type { AuthUser } from './auth'

/**
 * Database rows -> JSON shapes returned by the API. All dates are ISO 8601 UTC
 * strings, all money amounts are whole currency units (e.g. 1500 = $1,500).
 */

export const iso = (d: Date | null | undefined): string | null => (d ? new Date(d).toISOString() : null)

const DAY_MS = 24 * 60 * 60 * 1000

// ── Users ───────────────────────────────────────────────────────────────────

export function userDto(
  user: { id: string; email: string; createdAt: Date },
  role: StoredRole,
  extra: { canScheduleInterviews?: boolean } = {}
) {
  return {
    id: user.id,
    email: user.email,
    role,
    roleLabel: ROLE_LABELS[role],
    createdAt: iso(user.createdAt),
    canScheduleInterviews: extra.canScheduleInterviews ?? (role === 'admin' || role === 'super_admin'),
  }
}

/** The signed-in user, as returned by login, sign-up, refresh and GET /me. */
export function authUserDto(user: AuthUser) {
  return userDto(user, user.role, { canScheduleInterviews: user.canScheduleInterviews })
}

// ── Jobs ────────────────────────────────────────────────────────────────────

export function salaryDto(job: Pick<Job, 'salaryMin' | 'salaryMax' | 'currency' | 'salaryPeriod'>) {
  const min = job.salaryMin && job.salaryMin > 0 ? job.salaryMin : null
  const max = job.salaryMax && job.salaryMax > 0 ? job.salaryMax : null
  const symbol = CURRENCIES.find(c => c.value === job.currency)?.symbol ?? '$'
  const periodShort = SALARY_PERIODS.find(p => p.value === job.salaryPeriod)?.short ?? '/yr'
  const fmt = (n: number) => `${symbol}${n.toLocaleString('en-US')}`
  const display =
    min && max ? `${fmt(min)}–${fmt(max)}${periodShort}` : min ? `From ${fmt(min)}${periodShort}` : max ? `Up to ${fmt(max)}${periodShort}` : null
  return { min, max, currency: job.currency, period: job.salaryPeriod, display }
}

export function jobSummaryDto(job: Job) {
  const deadline = job.applicationDeadline
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    companyInitials: getCompanyInitials(job.company),
    companyColor: getCompanyColor(job.company),
    location: job.location,
    type: job.type,
    category: job.category,
    seniority: job.seniority,
    remoteType: job.remoteType,
    salary: salaryDto(job),
    skills: job.skills ?? [],
    status: job.status,
    postedAt: iso(job.postedAt),
    applicationDeadline: iso(deadline),
    deadlinePassed: deadline ? new Date(deadline).getTime() + DAY_MS < Date.now() : false,
  }
}

export function jobDetailDto(job: Job) {
  return {
    ...jobSummaryDto(job),
    description: job.description,
    responsibilities: job.responsibilities,
    requirements: job.requirements,
    niceToHave: job.niceToHave,
  }
}

/** Small job reference embedded in other objects. */
export function jobRefDto(job: Pick<Job, 'id' | 'title' | 'company'> | null | undefined) {
  if (!job) return null
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    companyInitials: getCompanyInitials(job.company),
    companyColor: getCompanyColor(job.company),
  }
}

// ── Candidate profile ───────────────────────────────────────────────────────

export const PROFILE_FIELDS = [
  'fullName', 'avatarUrl', 'primarySkill', 'yearsExp', 'expectedSalary', 'timezone', 'phone',
  'city', 'country', 'linkedinUrl', 'portfolioUrl', 'bio',
] as const

export function profileDto(userId: string, profile: CandidateProfile | null) {
  return {
    userId,
    fullName: profile?.fullName ?? null,
    avatarUrl: profile?.avatarUrl ?? null,
    primarySkill: profile?.primarySkill ?? null,
    yearsExp: profile?.yearsExp ?? null,
    expectedSalary: profile?.expectedSalary ?? null,
    timezone: profile?.timezone ?? null,
    phone: profile?.phone ?? null,
    city: profile?.city ?? null,
    country: profile?.country ?? null,
    linkedinUrl: profile?.linkedinUrl ?? null,
    portfolioUrl: profile?.portfolioUrl ?? null,
    bio: profile?.bio ?? null,
    hasCv: !!profile?.cvUrl,
    cvFileName: cvDisplayName(profile?.cvUrl),
    createdAt: iso(profile?.createdAt),
    updatedAt: iso(profile?.updatedAt),
  }
}

// ── Applications ────────────────────────────────────────────────────────────

const FORM_KEYS = new Set<string>([
  ...APPLICATION_FORM_FIELDS.map(f => f.key).filter(k => k !== 'cvUrl'),
  ...APPLICATION_FORM_LEGACY_KEYS,
])

/** Answers stored in Application.formData, as plain strings (declarationConfirm -> boolean). */
export function formAnswersDto(formData: unknown): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {}
  if (!formData || typeof formData !== 'object' || Array.isArray(formData)) return out
  for (const [key, value] of Object.entries(formData as Record<string, unknown>)) {
    if (!FORM_KEYS.has(key)) continue
    if (key === 'declarationConfirm') {
      out[key] = value === true || value === 'Yes'
      continue
    }
    if (typeof value === 'string' && value.trim() !== '') out[key] = value
    else if (typeof value === 'number') out[key] = String(value)
  }
  return out
}

export function candidateNameFrom(
  profile: Pick<CandidateProfile, 'fullName'> | null | undefined,
  formData: unknown,
  email?: string | null
): string {
  const fd = formData && typeof formData === 'object' ? (formData as Record<string, unknown>) : {}
  if (profile?.fullName) return profile.fullName
  if (typeof fd.fullName === 'string' && fd.fullName.trim()) return fd.fullName.trim()
  if (email) return email.split('@')[0]
  return 'Unknown Candidate'
}

function cvFileNameFrom(app: Application): string | null {
  const fd = app.formData && typeof app.formData === 'object' ? (app.formData as Record<string, unknown>) : {}
  if (typeof fd.cvFileName === 'string' && fd.cvFileName.trim()) return fd.cvFileName.trim()
  return cvDisplayName(app.cv_url)
}

export function screeningDto(app: Application, audience: 'candidate' | 'staff') {
  const base = {
    status: app.screeningStatus as 'pending' | 'submitted' | 'approved' | 'rejected' | null,
    invitedAt: iso(app.screeningStartedAt),
    submittedAt: iso(app.screeningSubmittedAt),
    reviewedAt: iso(app.screeningReviewedAt),
    actionRequired: app.screeningStatus === 'pending',
  }
  if (audience === 'candidate') return base
  return { ...base, reviewedBy: app.screeningReviewedBy, notes: app.screeningNotes }
}

export function interviewSummaryDto(interview: Interview | null | undefined, audience: 'candidate' | 'staff' = 'staff') {
  if (!interview) return null
  const labels = audience === 'candidate' ? INTERVIEW_STATUS_LABELS_CANDIDATE : INTERVIEW_STATUS_LABELS
  return {
    id: interview.id,
    status: interview.status,
    statusLabel: labels[interview.status] ?? interview.status,
    scheduledAt: iso(interview.scheduledDate),
    timeZone: interview.timeZone,
    videoLink: interview.videoLink,
  }
}

export function invoiceSummaryDto(invoice: Invoice | null | undefined) {
  if (!invoice) return null
  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    amount: invoice.amount,
    currency: invoice.currency.toUpperCase(),
    status: invoice.status,
    dueAt: iso(invoice.dueAt),
  }
}

/** What a candidate sees about their own application (no internal notes, fees or feedback). */
export function candidateApplicationDto(
  app: Application & { job: Job },
  interview: Interview | null | undefined
) {
  return {
    id: app.id,
    job: jobSummaryDto(app.job),
    status: app.status,
    statusLabel: APPLICATION_STATUS_LABELS_CANDIDATE[app.status] ?? app.status,
    appliedAt: iso(app.appliedAt),
    source: app.source,
    hasCv: !!app.cv_url,
    cvFileName: cvFileNameFrom(app),
    coverLetter: app.coverLetter || null,
    answers: formAnswersDto(app.formData),
    screening: screeningDto(app, 'candidate'),
    interview: interviewSummaryDto(interview, 'candidate'),
  }
}

export type CandidateCard = {
  id: string
  name: string
  email: string | null
  profile: ReturnType<typeof profileDto> | null
}

export function candidateCard(
  userId: string,
  profile: CandidateProfile | null | undefined,
  email: string | null | undefined,
  formData?: unknown
): CandidateCard {
  return {
    id: userId,
    name: candidateNameFrom(profile, formData, email),
    email: email ?? null,
    profile: profile ? profileDto(userId, profile) : null,
  }
}

/** What companies and admins see about an application. */
export function staffApplicationDto(
  app: Application & { job: Job },
  related: {
    profile?: CandidateProfile | null
    email?: string | null
    interview?: Interview | null
    invoice?: Invoice | null
    audience: 'company' | 'admin'
  }
) {
  const dto = {
    id: app.id,
    job: jobSummaryDto(app.job),
    candidate: candidateCard(app.userId, related.profile, related.email, app.formData),
    status: app.status,
    statusLabel: APPLICATION_STATUS_LABELS_DASHBOARD[app.status] ?? app.status,
    appliedAt: iso(app.appliedAt),
    source: app.source,
    hasCv: !!app.cv_url,
    cvFileName: cvFileNameFrom(app),
    coverLetter: app.coverLetter || null,
    answers: formAnswersDto(app.formData),
    feedback: app.feedback,
    hire: {
      plan: app.hirePlan as 'percentage' | 'flat' | null,
      notes: app.hireNotes,
      requestedAt: iso(app.hireRequestedAt),
    },
    interview: interviewSummaryDto(related.interview),
    invoice: invoiceSummaryDto(related.invoice),
  }
  if (related.audience === 'admin') {
    return { ...dto, screening: screeningDto(app, 'staff'), placementFee: app.placement_fee }
  }
  return dto
}

// ── Interviews ──────────────────────────────────────────────────────────────

export function interviewerIds(interview: Pick<Interview, 'interviewers'>): string[] {
  return Array.isArray(interview.interviewers)
    ? (interview.interviewers as unknown[]).filter((x): x is string => typeof x === 'string')
    : []
}

export type InterviewPermissions = {
  canSchedule: boolean
  canMarkComplete: boolean
  canRequestCompletion: boolean
  canCancel: boolean
}

export function interviewDto(
  interview: Interview & { job?: Job | null },
  related: {
    audience: 'candidate' | 'company' | 'admin'
    candidateName?: string
    candidateEmail?: string | null
    interviewers?: { id: string; email: string | null }[]
    permissions?: InterviewPermissions
  }
) {
  const scheduled = interview.scheduledDate ? new Date(interview.scheduledDate) : null
  const base = {
    id: interview.id,
    applicationId: interview.applicationId,
    job: jobRefDto(interview.job ?? null),
    status: interview.status,
    statusLabel:
      (related.audience === 'candidate' ? INTERVIEW_STATUS_LABELS_CANDIDATE : INTERVIEW_STATUS_LABELS)[interview.status] ??
      interview.status,
    scheduledAt: iso(scheduled),
    timeZone: interview.timeZone,
    videoLink: interview.videoLink,
    notesForCandidate: interview.candidateNotes,
    interviewers: related.interviewers ?? interviewerIds(interview).map(id => ({ id, email: null as string | null })),
    isUpcoming: !!scheduled && scheduled.getTime() > Date.now() && interview.status === 'scheduled',
    createdAt: iso(interview.createdAt),
    updatedAt: iso(interview.updatedAt),
  }
  if (related.audience === 'candidate') return base

  return {
    ...base,
    candidate: {
      id: interview.candidateId,
      name: related.candidateName ?? 'Unknown Candidate',
      email: related.candidateEmail ?? null,
    },
    notesForPanel: interview.clientNotes,
    requestedBy: interview.requestedBy,
    requestedByUserId: interview.requestedByUserId,
    companyWantsToAttend: interview.clientRequestedToAttend,
    /** Scheduled more than 24 h ago and still not marked complete. */
    isStale: interview.status === 'scheduled' && !!scheduled && scheduled.getTime() < Date.now() - DAY_MS,
    permissions: related.permissions ?? null,
  }
}

// ── Invoices ────────────────────────────────────────────────────────────────

export function invoiceDto(
  invoice: Invoice & { application?: (Application & { job?: Job | null }) | null },
  related: { clientEmail?: string | null; candidateName?: string | null } = {}
) {
  const due = new Date(invoice.dueAt)
  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    applicationId: invoice.applicationId,
    job: jobRefDto(invoice.application?.job ?? null),
    candidateName: related.candidateName ?? null,
    clientId: invoice.clientId,
    clientEmail: related.clientEmail ?? null,
    planType: invoice.planType,
    baseAmount: invoice.baseAmount,
    discountPercent: invoice.discountPercent,
    amount: invoice.amount,
    currency: invoice.currency.toUpperCase(),
    status: invoice.status,
    dueAt: iso(due),
    daysUntilDue: invoice.status === 'pending' ? Math.ceil((due.getTime() - Date.now()) / DAY_MS) : null,
    paidAt: iso(invoice.paidAt),
    cancelledAt: iso(invoice.terminatedAt),
    paymentMethod: invoice.paymentMethod,
    paymentReference: invoice.paymentReference,
    paymentReportedAt: iso(invoice.paymentNotifiedAt),
    createdAt: iso(invoice.createdAt),
    updatedAt: iso(invoice.updatedAt),
  }
}

// ── Subscriptions ───────────────────────────────────────────────────────────

export function subscriptionDto(sub: Subscription | null | undefined, email?: string | null) {
  if (!sub) return null
  const tier = SUBSCRIPTION_TIERS.find(t => t.value === sub.tier)
  const expires = new Date(sub.expiresAt)
  const isActive = sub.status === 'active' && expires.getTime() > Date.now()
  return {
    id: sub.id,
    userId: sub.userId,
    email: email ?? undefined,
    tier: sub.tier,
    tierLabel: tier?.label ?? sub.tier,
    discountPercent: isActive ? tier?.discountPercent ?? 0 : 0,
    status: sub.status,
    isActive,
    startedAt: iso(sub.startedAt),
    expiresAt: iso(expires),
    daysUntilExpiry: Math.ceil((expires.getTime() - Date.now()) / DAY_MS),
    firstPaymentAmount: sub.firstPaymentAmount,
    renewalAmount: sub.renewalAmount,
    renewalReminderSentAt: iso(sub.renewalReminderSentAt),
    createdAt: iso(sub.createdAt),
  }
}

// ── Notifications ───────────────────────────────────────────────────────────

/** Maps the website link stored on a notification to an app screen. */
export function notificationTarget(link: string | null): { screen: string; id?: string } | null {
  if (!link) return null
  let url: URL
  try {
    url = new URL(link, 'https://app.local')
  } catch {
    return null
  }
  const p = url.pathname.replace(/\/+$/, '') || '/'
  const id = url.searchParams.get('id') || undefined
  if (p === '/invoice') return id ? { screen: 'invoice', id } : { screen: 'invoices' }
  if (p.startsWith('/dashboard/invoices')) return { screen: 'invoices' }
  if (p === '/dashboard/interviews') return { screen: 'interviews' }
  if (p === '/dashboard/applications') return { screen: 'applications' }
  if (p === '/dashboard/hire-approvals') return { screen: 'hire-requests' }
  if (p === '/dashboard/screenings') return { screen: 'screenings' }
  if (p === '/dashboard/client-requests') return { screen: 'hiring-requests' }
  if (p === '/dashboard/my-requests') return { screen: 'my-hiring-requests' }
  if (p === '/dashboard/contact-messages') return { screen: 'contact-messages' }
  if (p === '/dashboard') return { screen: 'dashboard' }
  if (p === '/account') return { screen: 'candidate-home' }
  if (p.startsWith('/account/interviews/')) return { screen: 'interview', id: p.split('/').pop() }
  if (p === '/jobs') return { screen: 'jobs' }
  if (p.startsWith('/jobs/')) return { screen: 'job', id: p.split('/').pop() }
  return null
}

export function notificationDto(n: Notification) {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    message: n.message,
    link: n.link,
    target: notificationTarget(n.link),
    read: n.read,
    createdAt: iso(n.createdAt),
  }
}

// ── Hiring requests (Client_Requests) ───────────────────────────────────────

export function hiringRequestDto(r: Client_Requests) {
  return {
    id: r.id,
    companyName: r.company_name,
    contactName: r.contactName,
    contactEmail: r.contact_email,
    companyWebsite: r.companyWebsite,
    companySize: r.companySize,
    roleTitle: r.role_title,
    seniority: r.seniority,
    remoteType: r.remoteType,
    location: r.location,
    techStack: r.tech_stack ?? [],
    budget: {
      min: r.budget_min,
      max: r.budget_max,
      currency: r.currency,
      period: r.budgetPeriod,
    },
    workingHours: r.working_hours,
    urgency: r.urgency,
    requirements: r.requirements,
    status: r.status,
    statusLabel: HIRING_REQUEST_STATUS_LABELS[r.status] ?? r.status,
    userId: r.userId,
    createdAt: iso(r.created_at),
  }
}

// ── Screening ───────────────────────────────────────────────────────────────

export function screeningQuestionDto(q: ScreeningQuestion) {
  return { id: q.id, question: q.question, timeLimit: q.timeLimit, order: q.order }
}

// ── CMS / contact ───────────────────────────────────────────────────────────

export function teamMemberDto(m: TeamMember) {
  return {
    id: m.id,
    name: m.name,
    role: m.role,
    bio: m.bio,
    imageUrl: m.imageUrl,
    order: m.order,
    active: m.active,
    createdAt: iso(m.createdAt),
    updatedAt: iso(m.updatedAt),
  }
}

export function contactMessageDto(m: ContactMessage) {
  return {
    id: m.id,
    firstName: m.firstName,
    lastName: m.lastName,
    email: m.email,
    company: m.company,
    message: m.message,
    read: m.read,
    createdAt: iso(m.createdAt),
  }
}

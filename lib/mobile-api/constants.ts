/**
 * Values, labels and limits used by the website, collected in one place so the
 * mobile API (and GET /api/mobile/v1/config) can expose exactly the same
 * options, wording and rules as the website forms.
 */

export const ROLES = ['candidate', 'recruiter', 'admin', 'super_admin'] as const
export type Role = (typeof ROLES)[number]
export type StoredRole = Role | 'suspended'

export const ADMIN_ROLES: readonly Role[] = ['admin', 'super_admin']

export const ROLE_LABELS: Record<StoredRole, string> = {
  candidate: 'Candidate',
  recruiter: 'Company',
  admin: 'Admin',
  super_admin: 'Super Admin',
  suspended: 'Suspended',
}

// ── Jobs ────────────────────────────────────────────────────────────────────
export const JOB_TYPES = ['Full-time', 'Part-time', 'Contract', 'Internship'] as const
/** The public jobs page also offers "Freelance" as a filter. */
export const JOB_TYPE_FILTERS = ['Full-time', 'Contract', 'Part-time', 'Freelance'] as const

/**
 * Job.status values. The website creates every job as "published"; "closed"
 * (also used by account deletion) hides it from the public list and stops new
 * applications.
 */
export const JOB_STATUSES = ['published', 'closed'] as const

export const JOB_CATEGORIES = [
  'Engineering', 'Product', 'Design', 'Marketing', 'Sales', 'Operations', 'Finance',
  'Human Resources', 'Customer Support', 'Data & Analytics', 'Other',
] as const

export const SENIORITY_LEVELS = [
  { value: 'junior', label: 'Junior' },
  { value: 'mid', label: 'Mid-Level' },
  { value: 'senior', label: 'Senior' },
  { value: 'lead', label: 'Lead / Principal' },
] as const

export const REMOTE_TYPES = [
  { value: 'remote', label: 'Remote' },
  { value: 'hybrid', label: 'Hybrid' },
  { value: 'onsite', label: 'On-site' },
] as const

export const CURRENCIES = [
  { value: 'USD', label: 'USD ($)', symbol: '$' },
  { value: 'EUR', label: 'EUR (€)', symbol: '€' },
  { value: 'GBP', label: 'GBP (£)', symbol: '£' },
  { value: 'PKR', label: 'PKR (₨)', symbol: '₨' },
  { value: 'INR', label: 'INR (₹)', symbol: '₹' },
  { value: 'AED', label: 'AED (د.إ)', symbol: 'د.إ' },
] as const

export const SALARY_PERIODS = [
  { value: 'year', label: 'Per Year', short: '/yr' },
  { value: 'month', label: 'Per Month', short: '/mo' },
] as const

/** Region filter on the public jobs page (matches Job.location exactly). */
export const JOB_REGIONS = ['Worldwide', 'USA', 'UK', 'EMEA', 'APAC'] as const

export const JOB_SORTS = [
  { value: 'newest', label: 'Most Recent' },
  { value: 'salary-desc', label: 'Highest Salary' },
  { value: 'salary-asc', label: 'Lowest Salary' },
] as const

// ── Applications ────────────────────────────────────────────────────────────
export const APPLICATION_STATUSES = [
  'pending', 'shortlisted', 'hire_pending', 'awaiting_payment', 'hired', 'rejected', 'hire_cancelled',
] as const
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number]

/** Labels the candidate sees on the website ("My Account"). */
export const APPLICATION_STATUS_LABELS_CANDIDATE: Record<string, string> = {
  pending: 'Pending Review',
  shortlisted: 'Shortlisted',
  hire_pending: 'Hire Requested',
  awaiting_payment: 'Hire Approved',
  hired: 'Hired',
  rejected: 'Not Selected',
  hire_cancelled: 'Hire Cancelled',
}

/** Labels companies and admins see on the website dashboard. */
export const APPLICATION_STATUS_LABELS_DASHBOARD: Record<string, string> = {
  pending: 'Pending',
  shortlisted: 'Shortlisted',
  hire_pending: 'Hire Pending',
  awaiting_payment: 'Awaiting Payment',
  hired: 'Hired',
  rejected: 'Rejected',
  hire_cancelled: 'Hire Cancelled',
}

/** Once an application reaches one of these, it can no longer be rejected or re-requested. */
export const HIRE_STAGE_STATUSES = ['hire_pending', 'awaiting_payment', 'hired', 'hire_cancelled'] as const

/** Options of the website's long application form (components/LongApplicationForm.tsx). */
export const APPLICATION_DEPARTMENTS = [
  'Product', 'UI/UX Design', 'Android Development', 'Backend Development', 'Frontend Development',
  'Quality Assurance', 'Marketing', 'Graphic Design', 'Content Writing', 'Business Development',
  'Human Resources', 'Finance', 'Operations', 'Research & Development', 'Community Management',
  'Information Technology', 'Engineering', 'Fintech',
] as const

export const REMOTE_WORK_OPTIONS = ['Yes', 'No', 'Yes, with limitations'] as const

export type FormFieldDef = {
  key: string
  label: string
  type: 'text' | 'email' | 'tel' | 'url' | 'textarea' | 'select' | 'radio' | 'file' | 'checkbox'
  required: boolean
  section: 'basic' | 'preferences' | 'experience' | 'scenarios' | 'declaration'
  options?: readonly string[]
  maxLength?: number
}

export const APPLICATION_FORM_SECTIONS = [
  { key: 'basic', title: 'Basic Information', description: null },
  { key: 'preferences', title: 'Job Preferences', description: null },
  { key: 'experience', title: 'Background & Experience', description: null },
  {
    key: 'scenarios',
    title: 'Scenario Questions',
    description: 'Answer freely. We are evaluating clarity, initiative, communication, and problem-solving.',
  },
  { key: 'declaration', title: 'Declaration', description: null },
] as const

/**
 * Same fields, labels, order and required flags as the website's application form.
 * Note: the website shows "CV / Resume Upload *" but does not actually enforce it,
 * so the API treats the CV as optional too.
 */
export const APPLICATION_FORM_FIELDS: FormFieldDef[] = [
  { key: 'fullName', label: 'Full Name', type: 'text', required: true, section: 'basic', maxLength: 120 },
  { key: 'email', label: 'Email Address', type: 'email', required: true, section: 'basic', maxLength: 254 },
  { key: 'phone', label: 'Phone Number', type: 'tel', required: true, section: 'basic', maxLength: 40 },
  { key: 'city', label: 'City', type: 'text', required: false, section: 'basic', maxLength: 120 },
  { key: 'university', label: 'University or Institute', type: 'text', required: true, section: 'basic', maxLength: 200 },
  { key: 'degree', label: 'Degree or Program', type: 'text', required: true, section: 'basic', maxLength: 200 },
  { key: 'semester', label: 'Graduation Year', type: 'text', required: false, section: 'basic', maxLength: 40 },
  { key: 'linkedin', label: 'LinkedIn Profile', type: 'url', required: false, section: 'basic', maxLength: 500 },
  { key: 'portfolio', label: 'Portfolio, GitHub, Writing, Design, or Project Link', type: 'url', required: false, section: 'basic', maxLength: 500 },
  { key: 'cvUrl', label: 'CV / Resume Upload (PDF, max 4 MB)', type: 'file', required: false, section: 'basic' },
  { key: 'preferredDept', label: 'Preferred Department', type: 'select', required: true, section: 'preferences', options: APPLICATION_DEPARTMENTS },
  { key: 'remoteWork', label: 'Can you work remotely using spread communication channels?', type: 'radio', required: true, section: 'preferences', options: REMOTE_WORK_OPTIONS },
  { key: 'experience', label: 'Experience, coursework, volunteering, freelance work, or community involvement.', type: 'textarea', required: false, section: 'experience', maxLength: 5000 },
  { key: 'proudProject', label: 'Describe one project you are proud of.', type: 'textarea', required: false, section: 'experience', maxLength: 5000 },
  { key: 'techSkills', label: 'Software, technical, or creative skills.', type: 'textarea', required: false, section: 'experience', maxLength: 5000 },
  { key: 'languages', label: 'Languages you can work in.', type: 'text', required: false, section: 'experience', maxLength: 500 },
  { key: 'achievements', label: 'Achievements, certifications, or communities.', type: 'textarea', required: false, section: 'experience', maxLength: 5000 },
  { key: 'scenarioDeadline', label: 'You receive a task with an unclear deadline. What do you do?', type: 'textarea', required: false, section: 'scenarios', maxLength: 5000 },
  { key: 'scenarioDisagree', label: 'A teammate disagrees with your idea. How do you handle it?', type: 'textarea', required: false, section: 'scenarios', maxLength: 5000 },
  { key: 'declarationConfirm', label: 'I confirm that the information above is accurate and consent to Remote Hirring sharing my application with potential employers.', type: 'checkbox', required: true, section: 'declaration' },
]

/**
 * Older keys the website still stores in Application.formData (hidden in the
 * current form, shown on the dashboard when present). Accepted and returned as-is.
 */
export const APPLICATION_FORM_LEGACY_KEYS = [
  'motivationJoin', 'motivationExcites', 'motivationValue', 'biggestStrength', 'biggestGrowth',
  'careerGoals', 'scenarioMissDeadline', 'scenarioNewTask', 'scenarioSafety',
] as const

// ── Interviews ──────────────────────────────────────────────────────────────
export const INTERVIEW_STATUSES = ['pending', 'scheduled', 'completion_requested', 'completed', 'cancelled'] as const

export const INTERVIEW_STATUS_LABELS: Record<string, string> = {
  pending: 'Pending',
  scheduled: 'Scheduled',
  completion_requested: 'Awaiting Confirmation',
  completed: 'Completed',
  cancelled: 'Cancelled',
}

/** The candidate's "My Account" page shows pending interviews as "Pending Scheduling". */
export const INTERVIEW_STATUS_LABELS_CANDIDATE: Record<string, string> = {
  ...INTERVIEW_STATUS_LABELS,
  pending: 'Pending Scheduling',
}

/**
 * Time zone choices of the website's "Schedule Interview" form. The API also
 * accepts any IANA name (e.g. "Asia/Karachi"). The stored value is a label; the
 * interview time itself is always an exact instant (scheduledAt, UTC).
 */
export const INTERVIEW_TIME_ZONES = [
  { value: 'UTC', label: 'UTC', iana: 'UTC' },
  { value: 'EST', label: 'EST (New York)', iana: 'America/New_York' },
  { value: 'PST', label: 'PST (Los Angeles)', iana: 'America/Los_Angeles' },
  { value: 'GMT', label: 'GMT (London)', iana: 'Europe/London' },
  { value: 'IST', label: 'IST (India)', iana: 'Asia/Kolkata' },
  { value: 'SGT', label: 'SGT (Singapore)', iana: 'Asia/Singapore' },
  { value: 'AEST', label: 'AEST (Sydney)', iana: 'Australia/Sydney' },
] as const

/** Interviews still "in progress" — a new interview can't be requested while one of these exists. */
export const ACTIVE_INTERVIEW_STATUSES = ['pending', 'scheduled', 'completion_requested', 'completed'] as const

// ── Hiring, invoices, subscriptions ─────────────────────────────────────────
export const HIRE_PLANS = [
  {
    value: 'percentage',
    label: 'One-Time % of Salary',
    description: "Fee is a percentage of the candidate's annual salary.",
    tiers: ['Junior: 15%', 'Mid-Level: 25%', 'Senior / Specialized: 40%'],
  },
  {
    value: 'flat',
    label: 'Flat Fee per Hire',
    description: 'Fixed price per placement, regardless of salary.',
    tiers: ['Entry-Level: $300', 'Mid-Level: $500', 'Senior / Specialized: $1,000'],
  },
] as const

export const INVOICE_STATUSES = ['pending', 'paid', 'cancelled'] as const
export const INVOICE_DUE_DAYS = 15

export const PAYMENT_METHODS = [
  { value: 'paypal_me', label: 'PayPal.me' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'other', label: 'Other' },
] as const

export const SUBSCRIPTION_TIERS = [
  { value: 'starter', label: 'Starter', discountPercent: 50 },
  { value: 'growth', label: 'Growth', discountPercent: 25 },
  { value: 'enterprise', label: 'Enterprise', discountPercent: 15 },
] as const
export const SUBSCRIPTION_STATUSES = ['active', 'expired', 'cancelled'] as const

export function tierDiscount(tier: string | null | undefined): number {
  return SUBSCRIPTION_TIERS.find(t => t.value === tier)?.discountPercent ?? 0
}

// ── Hiring requests (Client_Requests) ───────────────────────────────────────
export const HIRING_REQUEST_STATUSES = ['pending_review', 'approved', 'rejected'] as const

export const HIRING_REQUEST_STATUS_LABELS: Record<string, string> = {
  pending_review: 'Under Review',
  approved: 'Approved',
  rejected: 'Rejected',
}

export const COMPANY_SIZES = [
  { value: '1-10', label: '1–10 employees' },
  { value: '11-50', label: '11–50 employees' },
  { value: '51-200', label: '51–200 employees' },
  { value: '201-500', label: '201–500 employees' },
  { value: '500+', label: '500+ employees' },
] as const

export const URGENCY_OPTIONS = [
  { value: 'asap', label: 'ASAP' },
  { value: '2weeks', label: 'Within 2 weeks' },
  { value: '1month', label: 'Within 1 month' },
  { value: 'flexible', label: 'Flexible' },
] as const

// ── Screening ───────────────────────────────────────────────────────────────
export const SCREENING_STATUSES = ['pending', 'submitted', 'approved', 'rejected'] as const
export const SCREENING_RULES = {
  maxQuestionsPerJob: 10,
  minTimeLimitSeconds: 15,
  maxTimeLimitSeconds: 300,
  /** The website lets a candidate re-record each answer once before submitting. */
  retakesPerQuestion: 1,
  /** The website stops a recording after this many tab switches / app-backgrounding events. */
  maxTabSwitchWarnings: 3,
  allowedVideoExtensions: ['mp4', 'mov', 'webm', 'm4v'],
} as const

export const VIDEO_CONTENT_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
}

// ── Files ───────────────────────────────────────────────────────────────────
/**
 * The website's forms say 5 MB, but Vercel refuses any request over 4.5 MB before
 * it reaches this code (413 FUNCTION_PAYLOAD_TOO_LARGE, not the API's error
 * format). 4 MB keeps every accepted file under that, with room for the form data.
 */
export const CV_MAX_BYTES = 4 * 1024 * 1024
export const IMAGE_MAX_BYTES = 4 * 1024 * 1024
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const
export const SIGNED_URL_TTL_SECONDS = 3600

// ── Sign-up ─────────────────────────────────────────────────────────────────
export const PASSWORD_MIN_LENGTH = 8
export const PASSWORD_MAX_LENGTH = 72 // bcrypt only uses the first 72 bytes

/** Company (recruiter) accounts must use a work email — same list as the website. */
export const FREE_EMAIL_DOMAINS = [
  'gmail.com', 'yahoo.com', 'yahoo.co.uk', 'outlook.com', 'hotmail.com',
  'live.com', 'msn.com', 'aol.com', 'icloud.com', 'me.com', 'mac.com',
  'protonmail.com', 'proton.me', 'mail.com', 'gmx.com', 'gmx.net',
  'yandex.com', 'yandex.ru', 'qq.com', '163.com', '126.com', 'rediffmail.com',
  'zoho.com', 'tutanota.com', 'fastmail.com',
] as const

export const HR_EMAIL = 'hr@remotehirring.com'

export function siteUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL || 'https://hiring-remote.vercel.app'
}

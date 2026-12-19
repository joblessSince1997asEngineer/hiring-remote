import { ok, publicRoute } from '@/lib/mobile-api/http'
import { accessTokenTtl, refreshTokenTtl } from '@/lib/mobile-api/tokens'
import {
  APPLICATION_DEPARTMENTS,
  APPLICATION_FORM_FIELDS,
  APPLICATION_FORM_SECTIONS,
  APPLICATION_STATUSES,
  APPLICATION_STATUS_LABELS_CANDIDATE,
  APPLICATION_STATUS_LABELS_DASHBOARD,
  COMPANY_SIZES,
  CURRENCIES,
  CV_MAX_BYTES,
  FREE_EMAIL_DOMAINS,
  HIRE_PLANS,
  HIRING_REQUEST_STATUSES,
  HIRING_REQUEST_STATUS_LABELS,
  HR_EMAIL,
  IMAGE_MAX_BYTES,
  IMAGE_TYPES,
  INTERVIEW_STATUSES,
  INTERVIEW_STATUS_LABELS,
  INTERVIEW_TIME_ZONES,
  INVOICE_DUE_DAYS,
  INVOICE_STATUSES,
  JOB_CATEGORIES,
  JOB_REGIONS,
  JOB_SORTS,
  JOB_STATUSES,
  JOB_TYPES,
  JOB_TYPE_FILTERS,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PAYMENT_METHODS,
  REMOTE_TYPES,
  REMOTE_WORK_OPTIONS,
  ROLE_LABELS,
  SALARY_PERIODS,
  SCREENING_RULES,
  SCREENING_STATUSES,
  SENIORITY_LEVELS,
  SUBSCRIPTION_STATUSES,
  SUBSCRIPTION_TIERS,
  URGENCY_OPTIONS,
  VIDEO_CONTENT_TYPES,
  siteUrl,
} from '@/lib/mobile-api/constants'
import { HIRING_REQUEST_DECLARATION } from '@/lib/mobile-api/services/hiring-requests'

const labelled = (values: readonly string[], labels: Record<string, string>) =>
  values.map(value => ({ value, label: labels[value] ?? value }))

/**
 * GET /api/mobile/v1/config
 * Every option list, label and limit the website forms use, so the app can
 * build the same dropdowns and validation without hard-coding them.
 */
export const GET = publicRoute(async () =>
  ok(
    {
      apiVersion: 1,
      siteUrl: siteUrl(),
      supportEmail: HR_EMAIL,
      auth: {
        passwordMinLength: PASSWORD_MIN_LENGTH,
        passwordMaxLength: PASSWORD_MAX_LENGTH,
        accessTokenTtlSeconds: accessTokenTtl(),
        refreshTokenTtlSeconds: refreshTokenTtl(),
        signUpRoles: [
          { value: 'candidate', label: ROLE_LABELS.candidate },
          { value: 'recruiter', label: ROLE_LABELS.recruiter },
        ],
        roles: Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label })),
        /** Company accounts must not use these email domains. */
        blockedCompanyEmailDomains: FREE_EMAIL_DOMAINS,
        resetCodeLength: 6,
        resetCodeTtlMinutes: 15,
      },
      jobs: {
        types: JOB_TYPES,
        typeFilters: JOB_TYPE_FILTERS,
        categories: JOB_CATEGORIES,
        seniorityLevels: SENIORITY_LEVELS,
        remoteTypes: REMOTE_TYPES,
        currencies: CURRENCIES,
        salaryPeriods: SALARY_PERIODS,
        regions: JOB_REGIONS,
        sorts: JOB_SORTS,
        statuses: JOB_STATUSES,
      },
      applications: {
        statuses: APPLICATION_STATUSES.map(value => ({
          value,
          candidateLabel: APPLICATION_STATUS_LABELS_CANDIDATE[value],
          dashboardLabel: APPLICATION_STATUS_LABELS_DASHBOARD[value],
        })),
        form: { sections: APPLICATION_FORM_SECTIONS, fields: APPLICATION_FORM_FIELDS },
        departments: APPLICATION_DEPARTMENTS,
        remoteWorkOptions: REMOTE_WORK_OPTIONS,
        cv: { maxBytes: CV_MAX_BYTES, contentTypes: ['application/pdf'] },
      },
      interviews: {
        statuses: labelled(INTERVIEW_STATUSES, INTERVIEW_STATUS_LABELS),
        timeZones: INTERVIEW_TIME_ZONES,
        defaultDurationMinutes: 60,
      },
      hiring: {
        plans: HIRE_PLANS,
        invoiceStatuses: INVOICE_STATUSES,
        invoiceDueDays: INVOICE_DUE_DAYS,
        paymentMethods: PAYMENT_METHODS,
        subscriptionTiers: SUBSCRIPTION_TIERS,
        subscriptionStatuses: SUBSCRIPTION_STATUSES,
      },
      hiringRequests: {
        statuses: labelled(HIRING_REQUEST_STATUSES, HIRING_REQUEST_STATUS_LABELS),
        companySizes: COMPANY_SIZES,
        urgencyOptions: URGENCY_OPTIONS,
        declaration: HIRING_REQUEST_DECLARATION,
      },
      screening: {
        statuses: SCREENING_STATUSES,
        rules: SCREENING_RULES,
        videoContentTypes: VIDEO_CONTENT_TYPES,
      },
      images: { maxBytes: IMAGE_MAX_BYTES, contentTypes: IMAGE_TYPES },
    },
    { headers: { 'Cache-Control': 'public, max-age=300' } }
  )
)

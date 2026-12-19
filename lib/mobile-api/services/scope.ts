import type { Application, Interview, Invoice, Job } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { notFound } from '../errors'
import { isValidId } from '../validate'
import type { AuthUser } from '../auth'

/**
 * Access rules shared by the company and admin endpoints:
 * - admins (admin, super_admin) can reach every job, application, interview and invoice;
 * - companies (recruiter) only reach jobs they own (Job.recruiterId) and what belongs to them.
 * Anything outside the caller's scope is reported as 404 so ids of other
 * companies' records are never confirmed.
 */

export async function companyJobIds(userId: string): Promise<string[]> {
  const jobs = await prisma.job.findMany({ where: { recruiterId: userId }, select: { id: true } })
  return jobs.map(j => j.id)
}

export async function loadJobForStaff(user: AuthUser, jobId: string): Promise<Job> {
  if (!isValidId(jobId)) throw notFound('Job')
  const job = await prisma.job.findUnique({ where: { id: jobId } })
  if (!job || (!user.isAdmin && job.recruiterId !== user.id)) throw notFound('Job')
  return job
}

export type ApplicationWithJob = Application & { job: Job }

export async function loadApplicationForStaff(user: AuthUser, applicationId: string): Promise<ApplicationWithJob> {
  if (!isValidId(applicationId)) throw notFound('Application')
  const app = await prisma.application.findUnique({ where: { id: applicationId }, include: { job: true } })
  if (!app || (!user.isAdmin && app.job.recruiterId !== user.id)) throw notFound('Application')
  return app
}

export async function loadApplicationForCandidate(user: AuthUser, applicationId: string): Promise<ApplicationWithJob> {
  if (!isValidId(applicationId)) throw notFound('Application')
  const app = await prisma.application.findUnique({ where: { id: applicationId }, include: { job: true } })
  if (!app || app.userId !== user.id) throw notFound('Application')
  return app
}

export type InterviewWithJob = Interview & { job: Job }

export async function loadInterviewForStaff(user: AuthUser, interviewId: string): Promise<InterviewWithJob> {
  if (!isValidId(interviewId)) throw notFound('Interview')
  const interview = await prisma.interview.findUnique({ where: { id: interviewId }, include: { job: true } })
  if (!interview || (!user.isAdmin && interview.job.recruiterId !== user.id)) throw notFound('Interview')
  return interview
}

export type InvoiceWithApp = Invoice & { application: Application & { job: Job } }

export async function loadInvoiceForStaff(user: AuthUser, invoiceId: string): Promise<InvoiceWithApp> {
  if (!isValidId(invoiceId)) throw notFound('Invoice')
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: { application: { include: { job: true } } },
  })
  if (!invoice || (!user.isAdmin && invoice.clientId !== user.id)) throw notFound('Invoice')
  return invoice
}

/** The most recent interview of each application. */
export async function latestInterviewsByApplication(applicationIds: string[]): Promise<Map<string, Interview>> {
  const map = new Map<string, Interview>()
  if (applicationIds.length === 0) return map
  const rows = await prisma.interview.findMany({
    where: { applicationId: { in: applicationIds } },
    orderBy: { createdAt: 'desc' },
  })
  for (const row of rows) if (!map.has(row.applicationId)) map.set(row.applicationId, row)
  return map
}

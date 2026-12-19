import { randomUUID } from 'crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { ApiError, forbidden } from '../errors'
import type { AuthUser } from '../auth'
import { hashPassword } from '../passwords'
import {
  CV_BUCKET,
  SCREENING_BUCKET,
  cvPathFromStoredUrl,
  removeStorageFiles,
  screeningPathFromStored,
} from '../storage'

/**
 * Deletes the signed-in user's account (required by the App Store and Google
 * Play for apps that let people sign up).
 *
 * The account is anonymised, not hard-deleted, so invoices, jobs and interview
 * history that other people rely on stay consistent. This follows the same
 * steps as the website's account-deletion feature that is in review
 * (pull request #1), so both produce identical results:
 *  1. CV files and screening videos are removed from storage.
 *  2. In one transaction: personal data (profile, saved jobs, notifications,
 *     reset codes, contact messages, screening answers, application answers)
 *     is deleted; remaining records point to an anonymous id; the user row gets
 *     a random email and password and the role "deleted".
 */
export async function deleteAccount(user: AuthUser): Promise<void> {
  if (user.isSuperAdmin) {
    throw forbidden(
      'Super admin accounts cannot be deleted from the app. Ask another super admin to change your role first.'
    )
  }

  const userId = user.id
  const applications = await prisma.application.findMany({
    where: { userId },
    select: { id: true, cv_url: true },
  })
  const applicationIds = applications.map(a => a.id)
  const [profile, screeningResponses, panelInterviews] = await Promise.all([
    prisma.candidateProfile.findUnique({ where: { userId }, select: { cvUrl: true } }),
    applicationIds.length
      ? prisma.screeningResponse.findMany({
          where: { applicationId: { in: applicationIds } },
          select: { videoUrl: true },
        })
      : Promise.resolve([] as { videoUrl: string }[]),
    prisma.interview.findMany({
      where: { interviewers: { array_contains: [userId] } },
      select: { id: true, interviewers: true },
    }),
  ])

  const cvPaths = [profile?.cvUrl, ...applications.map(a => a.cv_url)]
    .map(cvPathFromStoredUrl)
    .filter((p): p is string => !!p)
  const videoPaths = screeningResponses
    .map(r => screeningPathFromStored(r.videoUrl))
    .filter((p): p is string => !!p)

  // Files first: if this fails nothing in the database has changed and the user can retry.
  await removeStorageFiles(CV_BUCKET, cvPaths)
  await removeStorageFiles(SCREENING_BUCKET, videoPaths)

  const anonymousId = `deleted-${randomUUID()}`
  const anonymousEmail = `${randomUUID()}@deleted.invalid`
  const replacementPassword = await hashPassword(randomUUID())

  try {
    await prisma.$transaction(async tx => {
      await tx.passwordResetToken.deleteMany({ where: { userId } })
      await tx.savedJob.deleteMany({ where: { userId } })
      await tx.contactMessage.deleteMany({ where: { email: { equals: user.email, mode: 'insensitive' } } })

      if (applicationIds.length) {
        await tx.screeningResponse.deleteMany({ where: { applicationId: { in: applicationIds } } })
      }

      await tx.application.updateMany({
        where: { userId },
        data: {
          userId: anonymousId,
          coverLetter: null,
          cv_url: null,
          formData: Prisma.DbNull,
          feedback: null,
          hirePlan: null,
          hireNotes: null,
          hireRequestedAt: null,
          screeningStatus: null,
          screeningStartedAt: null,
          screeningSubmittedAt: null,
          screeningReviewedAt: null,
          screeningReviewedBy: null,
          screeningNotes: null,
          screeningAttempts: 0,
        },
      })
      await tx.application.updateMany({
        where: { screeningReviewedBy: userId },
        data: { screeningReviewedBy: null },
      })
      await tx.interview.updateMany({
        where: { candidateId: userId },
        data: { candidateId: anonymousId, candidateNotes: null, videoLink: null },
      })
      await tx.interview.updateMany({
        where: { requestedByUserId: userId },
        data: { requestedByUserId: null, clientNotes: null, interviewers: [] },
      })
      for (const interview of panelInterviews) {
        await tx.interview.update({
          where: { id: interview.id },
          data: {
            interviewers: Array.isArray(interview.interviewers)
              ? (interview.interviewers as unknown[]).filter(id => id !== userId) as Prisma.InputJsonValue
              : [],
          },
        })
      }
      await tx.job.updateMany({
        where: { recruiterId: userId },
        data: { recruiterId: anonymousId, status: 'closed' },
      })
      await tx.client_Requests.updateMany({
        where: { userId },
        data: { userId: null, contact_email: anonymousEmail, contactName: null },
      })
      await tx.invoice.updateMany({ where: { clientId: userId }, data: { clientId: anonymousId } })
      await tx.candidateProfile.deleteMany({ where: { userId } })
      await tx.notification.deleteMany({ where: { userId } })
      await tx.subscription.updateMany({
        where: { userId },
        data: { status: 'cancelled', renewalReminderSentAt: null },
      })
      await tx.roles.upsert({
        where: { user_id: userId },
        update: { role: 'deleted', allowRecruiterSchedule: false },
        create: { user_id: userId, role: 'deleted' },
      })
      await tx.user.update({
        where: { id: userId },
        data: { email: anonymousEmail, password: replacementPassword, role: 'deleted' },
      })
    })
  } catch (err) {
    console.error('[mobile-api] account deletion failed after files were removed:', err)
    throw new ApiError(
      500,
      'INTERNAL_ERROR',
      'Your files were removed but the account could not be deleted. Please try again or contact hr@remotehirring.com.'
    )
  }
}

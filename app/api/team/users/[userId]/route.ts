import { Prisma } from '@prisma/client'
import { createClient } from '@supabase/supabase-js'
import bcrypt from 'bcryptjs'
import { randomUUID } from 'crypto'
import { NextResponse } from 'next/server'
import { getUserId } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

type RouteContext = { params: Promise<{ userId: string }> }

async function authorizeUserAccess(targetUserId: string) {
  const userId = await getUserId()
  if (!userId) {
    return {
      userId: null,
      isSelf: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    }
  }

  if (userId === targetUserId) return { userId, isSelf: true, response: null }

  const role = await prisma.roles.findUnique({ where: { user_id: userId } })
  if (role?.role !== 'admin' && role?.role !== 'super_admin') {
    return {
      userId,
      isSelf: false,
      response: NextResponse.json({ error: 'Admin only' }, { status: 403 }),
    }
  }

  return { userId, isSelf: false, response: null }
}

export async function GET(_request: Request, { params }: RouteContext) {
  const { userId } = await params
  const auth = await authorizeUserAccess(userId)
  if (auth.response) return auth.response

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, role: true, createdAt: true },
    })
    if (!user || user.role === 'deleted') {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    const [
      role,
      candidateProfile,
      applications,
      jobs,
      clientRequests,
      interviews,
      invoices,
      subscription,
      notifications,
      savedJobs,
      contactMessages,
    ] = await Promise.all([
      prisma.roles.findUnique({ where: { user_id: userId } }),
      prisma.candidateProfile.findUnique({ where: { userId } }),
      prisma.application.findMany({
        where: { userId },
        include: {
          job: true,
          screeningResponses: true,
          invoice: {
            select: {
              id: true,
              invoiceNumber: true,
              planType: true,
              baseAmount: true,
              discountPercent: true,
              amount: true,
              currency: true,
              status: true,
              dueAt: true,
              paidAt: true,
              createdAt: true,
              paymentMethod: true,
              paymentReference: true,
              paymentNotifiedAt: true,
            },
          },
        },
      }),
      prisma.job.findMany({ where: { recruiterId: userId } }),
      prisma.client_Requests.findMany({ where: { userId } }),
      prisma.interview.findMany({
        where: {
          OR: [
            { candidateId: userId },
            { requestedByUserId: userId },
            { interviewers: { array_contains: [userId] } },
          ],
        },
        include: { job: true },
      }),
      prisma.invoice.findMany({
        where: { clientId: userId },
        select: {
          id: true,
          invoiceNumber: true,
          applicationId: true,
          jobId: true,
          planType: true,
          baseAmount: true,
          discountPercent: true,
          amount: true,
          currency: true,
          status: true,
          dueAt: true,
          remindersSent: true,
          terminatedAt: true,
          paidAt: true,
          createdAt: true,
          updatedAt: true,
          paymentMethod: true,
          paymentReference: true,
          paymentNotifiedAt: true,
        },
      }),
      prisma.subscription.findUnique({
        where: { userId },
        select: {
          id: true,
          tier: true,
          status: true,
          startedAt: true,
          expiresAt: true,
          firstPaymentAmount: true,
          renewalAmount: true,
          renewalReminderSentAt: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.notification.findMany({ where: { userId } }),
      prisma.savedJob.findMany({ where: { userId }, include: { job: true } }),
      prisma.contactMessage.findMany({
        where: { email: { equals: user.email, mode: 'insensitive' } },
      }),
    ])

    const data = {
      exportedAt: new Date().toISOString(),
      user,
      role,
      candidateProfile,
      applications,
      jobs,
      clientRequests,
      interviews,
      invoices,
      subscription,
      notifications,
      savedJobs,
      contactMessages,
    }

    return NextResponse.json(data, {
      headers: {
        'Content-Disposition': 'attachment; filename="user-data-export.json"',
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (error) {
    console.error('User data export failed:', error)
    return NextResponse.json({ error: 'Failed to export user data' }, { status: 500 })
  }
}

function getCandidateCvPath(value: string | null, projectHost: string): string | null {
  if (!value) return null

  try {
    const url = new URL(value)
    if (url.host !== projectHost) return null
    const marker = '/candidate_cvs/'
    const markerIndex = url.pathname.indexOf(marker)
    if (markerIndex === -1) return null
    const path = decodeURIComponent(url.pathname.slice(markerIndex + marker.length))
    return path && !path.includes('..') ? path : null
  } catch {
    return null
  }
}

function getScreeningVideoPath(value: string): string | null {
  const path = value.split('?')[0].replace(/^\/+/, '')
  return path && !path.includes('..') ? path : null
}

async function removeStorageFiles(
  bucket: 'candidate_cvs' | 'screening-videos',
  paths: string[],
  supabaseUrl: string,
  serviceRoleKey: string
) {
  if (paths.length === 0) return null

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  })
  const { error } = await supabase.storage.from(bucket).remove(paths)
  return error
}

export async function DELETE(request: Request, { params }: RouteContext) {
  const { userId } = await params
  const auth = await authorizeUserAccess(userId)
  if (auth.response) return auth.response

  let currentPassword: string | null = null
  if (auth.isSelf) {
    let suppliedPassword: unknown
    try {
      suppliedPassword = (await request.json()).currentPassword
    } catch {
      return NextResponse.json({ error: 'Current password is required' }, { status: 400 })
    }
    if (typeof suppliedPassword !== 'string' || !suppliedPassword) {
      return NextResponse.json({ error: 'Current password is required' }, { status: 400 })
    }
    currentPassword = suppliedPassword
  }

  let storageCleanupAttempted = false
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, password: true, role: true },
    })
    if (!user || user.role === 'deleted') {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    if (auth.isSelf) {
      if (!currentPassword) {
        return NextResponse.json({ error: 'Current password is required' }, { status: 400 })
      }
      const isBcrypt =
        user.password.startsWith('$2a$') ||
        user.password.startsWith('$2b$') ||
        user.password.startsWith('$2y$')
      const passwordMatches = isBcrypt
        ? await bcrypt.compare(currentPassword, user.password)
        : user.password === Buffer.from(currentPassword).toString('base64')
      if (!passwordMatches) {
        return NextResponse.json({ error: 'Current password is incorrect' }, { status: 403 })
      }
    }

    const role = await prisma.roles.findUnique({ where: { user_id: userId } })
    if (role?.role === 'super_admin' && !auth.isSelf) {
      return NextResponse.json({ error: 'Super-admin accounts cannot be deleted here' }, { status: 403 })
    }

    const applications = await prisma.application.findMany({
      where: { userId },
      select: { id: true, cv_url: true },
    })
    const applicationIds = applications.map((application) => application.id)
    const [profile, screeningResponses] = await Promise.all([
      prisma.candidateProfile.findUnique({
        where: { userId },
        select: { cvUrl: true },
      }),
      applicationIds.length
        ? prisma.screeningResponse.findMany({
            where: { applicationId: { in: applicationIds } },
            select: { videoUrl: true },
          })
        : Promise.resolve([]),
    ])
    const interviewsWithUserAsInterviewer = await prisma.interview.findMany({
      where: { interviewers: { array_contains: [userId] } },
      select: { id: true, interviewers: true },
    })

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    const projectHost = supabaseUrl ? new URL(supabaseUrl).host : ''
    const cvPaths = [...new Set([
      getCandidateCvPath(profile?.cvUrl ?? null, projectHost),
      ...applications.map((application) =>
        getCandidateCvPath(application.cv_url, projectHost)
      ),
    ].filter((path): path is string => Boolean(path)))]
    const videoPaths = [...new Set(
      screeningResponses
        .map((response) => getScreeningVideoPath(response.videoUrl))
        .filter((path): path is string => Boolean(path))
    )]

    if ((cvPaths.length || videoPaths.length) && (!supabaseUrl || !serviceRoleKey)) {
      return NextResponse.json(
        { error: 'Supabase Storage credentials are required to remove this user’s files' },
        { status: 500 }
      )
    }

    if (supabaseUrl && serviceRoleKey) {
      storageCleanupAttempted = cvPaths.length > 0 || videoPaths.length > 0
      const [cvError, videoError] = await Promise.all([
        removeStorageFiles('candidate_cvs', cvPaths, supabaseUrl, serviceRoleKey),
        removeStorageFiles('screening-videos', videoPaths, supabaseUrl, serviceRoleKey),
      ])
      if (cvError || videoError) {
        console.error('User storage cleanup failed:', { cvError, videoError })
        return NextResponse.json(
          {
            error: 'Some files could not be removed. Account data was unchanged; some files may already have been deleted.',
          },
          { status: 502 }
        )
      }
    }

    const anonymousId = `deleted-${randomUUID()}`
    const anonymousEmail = `${randomUUID()}@deleted.invalid`
    const replacementPassword = await bcrypt.hash(randomUUID(), 10)

    await prisma.$transaction(async (tx) => {
      await tx.passwordResetToken.deleteMany({ where: { userId } })
      await tx.savedJob.deleteMany({ where: { userId } })
      await tx.contactMessage.deleteMany({
        where: { email: { equals: user.email, mode: 'insensitive' } },
      })

      if (applicationIds.length) {
        await tx.screeningResponse.deleteMany({
          where: { applicationId: { in: applicationIds } },
        })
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
      await Promise.all(
        interviewsWithUserAsInterviewer.map((interview) =>
          tx.interview.update({
            where: { id: interview.id },
            data: {
              interviewers: Array.isArray(interview.interviewers)
                ? interview.interviewers.filter((interviewerId) => interviewerId !== userId)
                : [],
            },
          })
        )
      )
      await tx.job.updateMany({
        where: { recruiterId: userId },
        data: { recruiterId: anonymousId, status: 'closed' },
      })
      await tx.client_Requests.updateMany({
        where: { userId },
        data: { userId: null, contact_email: anonymousEmail, contactName: null },
      })
      await tx.invoice.updateMany({
        where: { clientId: userId },
        data: { clientId: anonymousId },
      })
      await tx.candidateProfile.deleteMany({ where: { userId } })
      await tx.notification.deleteMany({ where: { userId } })
      await tx.subscription.updateMany({
        where: { userId },
        data: {
          status: 'cancelled',
          renewalReminderSentAt: null,
        },
      })
      await tx.roles.upsert({
        where: { user_id: userId },
        update: { role: 'deleted', allowRecruiterSchedule: false },
        create: { user_id: userId, role: 'deleted' },
      })
      await tx.user.update({
        where: { id: userId },
        data: {
          email: anonymousEmail,
          password: replacementPassword,
          role: 'deleted',
        },
      })
    })

    const response = NextResponse.json({ success: true })
    if (auth.isSelf) response.cookies.delete('userId')
    return response
  } catch (error) {
    console.error('User deletion failed:', error)
    return NextResponse.json(
      {
        error: storageCleanupAttempted
          ? 'Database anonymization failed. Storage files may already have been removed; review them before retrying.'
          : 'Failed to delete user data',
      },
      { status: 500 }
    )
  }
}

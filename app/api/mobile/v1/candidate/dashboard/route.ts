import { prisma } from '@/lib/prisma'
import { authRoute, CANDIDATE, ok } from '@/lib/mobile-api/http'
import { HIRE_STAGE_STATUSES } from '@/lib/mobile-api/constants'
import { candidateApplicationDto, interviewDto, profileDto } from '@/lib/mobile-api/serializers'
import { latestInterviewsByApplication } from '@/lib/mobile-api/services/scope'

/**
 * GET /api/mobile/v1/candidate/dashboard
 * Home screen for candidates ("My Account" on the website): counts, things to
 * do (video screenings), upcoming interviews and the latest applications.
 */
export const GET = authRoute(CANDIDATE, async ({ user }) => {
  const [applications, interviews, savedCount, profile] = await Promise.all([
    prisma.application.findMany({ where: { userId: user.id }, orderBy: { appliedAt: 'desc' }, include: { job: true } }),
    prisma.interview.findMany({ where: { candidateId: user.id }, orderBy: { createdAt: 'desc' }, include: { job: true } }),
    prisma.savedJob.count({ where: { userId: user.id } }),
    prisma.candidateProfile.findUnique({ where: { userId: user.id } }),
  ])
  const latest = await latestInterviewsByApplication(applications.map(a => a.id))
  const now = Date.now()
  const upcoming = interviews
    .filter(i => i.status === 'scheduled' && i.scheduledDate && new Date(i.scheduledDate).getTime() > now)
    .sort((a, b) => new Date(a.scheduledDate!).getTime() - new Date(b.scheduledDate!).getTime())

  const profileView = profileDto(user.id, profile)
  const completion = ['fullName', 'phone', 'city', 'country', 'primarySkill', 'linkedinUrl', 'bio'] as const

  return ok({
    stats: {
      applications: applications.length,
      inProgress: applications.filter(a => ['pending', 'shortlisted', ...HIRE_STAGE_STATUSES].includes(a.status) && a.status !== 'hire_cancelled').length,
      hired: applications.filter(a => a.status === 'hired').length,
      interviews: interviews.length,
      upcomingInterviews: upcoming.length,
      savedJobs: savedCount,
      screeningsToComplete: applications.filter(a => a.screeningStatus === 'pending').length,
    },
    profile: {
      ...profileView,
      completionPercent: Math.round(
        ((completion.filter(k => !!profileView[k]).length + (profileView.hasCv ? 1 : 0)) / (completion.length + 1)) * 100
      ),
    },
    screeningsToComplete: applications
      .filter(a => a.screeningStatus === 'pending')
      .map(a => ({ applicationId: a.id, job: { id: a.job.id, title: a.job.title, company: a.job.company }, invitedAt: a.screeningStartedAt })),
    upcomingInterviews: upcoming.slice(0, 5).map(i => interviewDto(i, { audience: 'candidate' })),
    recentApplications: applications.slice(0, 5).map(a => candidateApplicationDto(a, latest.get(a.id))),
  })
})

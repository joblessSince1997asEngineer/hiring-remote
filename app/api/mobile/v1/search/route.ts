import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { authRoute, ok, query, STAFF } from '@/lib/mobile-api/http'
import { APPLICATION_STATUS_LABELS_DASHBOARD } from '@/lib/mobile-api/constants'
import { candidateNameFrom, iso } from '@/lib/mobile-api/serializers'
import { companyJobIds } from '@/lib/mobile-api/services/scope'
import { nonCandidateIds } from '@/lib/mobile-api/services/admin'

/**
 * GET /api/mobile/v1/search?q=react   (companies and admins)
 * The dashboard search box: jobs, candidates and applications matching q.
 * Companies only see their own jobs and the people who applied to them.
 */
export const GET = authRoute(STAFF, async ({ req, user }) => {
  const q = (query(req).get('q') || '').trim().slice(0, 100)
  if (q.length < 2) return ok({ query: q, jobs: [], candidates: [], applications: [] })
  const lower = q.toLowerCase()

  const jobIds = user.isAdmin ? null : await companyJobIds(user.id)
  const jobScope: Prisma.JobWhereInput = jobIds ? { id: { in: jobIds } } : {}

  const jobs = await prisma.job.findMany({
    where: {
      ...jobScope,
      OR: [
        { title: { contains: q, mode: 'insensitive' } },
        { company: { contains: q, mode: 'insensitive' } },
        { location: { contains: q, mode: 'insensitive' } },
      ],
    },
    select: { id: true, title: true, company: true, location: true, type: true, status: true },
    orderBy: { postedAt: 'desc' },
    take: 20,
  })

  // People: companies only see applicants to their jobs.
  const applicantIds = jobIds
    ? (await prisma.application.findMany({ where: { jobId: { in: jobIds } }, select: { userId: true }, distinct: ['userId'] })).map(a => a.userId)
    : null
  const profiles = await prisma.candidateProfile.findMany({
    where: {
      ...(applicantIds ? { userId: { in: applicantIds } } : {}),
      OR: [
        { fullName: { contains: q, mode: 'insensitive' } },
        { primarySkill: { contains: q, mode: 'insensitive' } },
      ],
    },
    take: 20,
  })
  const emailMatches = user.isAdmin
    ? await prisma.user.findMany({
        where: { email: { contains: q, mode: 'insensitive' }, role: { not: 'deleted' }, id: { notIn: await nonCandidateIds() } },
        select: { id: true },
        take: 20,
      })
    : []

  // Applications: recent ones whose candidate name, job title or status matches (same as the website).
  const recent = await prisma.application.findMany({
    where: jobIds ? { jobId: { in: jobIds } } : {},
    include: { job: { select: { id: true, title: true, company: true } } },
    orderBy: { appliedAt: 'desc' },
    take: 500,
  })
  const profileIds = new Set(profiles.map(p => p.userId))
  const matchedApps = recent
    .filter(a => {
      const fd = (a.formData && typeof a.formData === 'object' ? a.formData : {}) as Record<string, unknown>
      const name = typeof fd.fullName === 'string' ? fd.fullName.toLowerCase() : ''
      return name.includes(lower) || a.job.title.toLowerCase().includes(lower) || a.status.includes(lower) || profileIds.has(a.userId)
    })
    .slice(0, 20)

  const candidateIds = [...new Set([...profiles.map(p => p.userId), ...emailMatches.map(u => u.id), ...matchedApps.map(a => a.userId)])].slice(0, 30)
  const [people, peopleProfiles] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: candidateIds } }, select: { id: true, email: true } }),
    prisma.candidateProfile.findMany({ where: { userId: { in: candidateIds } } }),
  ])
  const emailBy = new Map(people.map(u => [u.id, u.email]))
  const profileBy = new Map(peopleProfiles.map(p => [p.userId, p]))
  const formBy = new Map(matchedApps.map(a => [a.userId, a.formData]))

  return ok({
    query: q,
    jobs,
    candidates: candidateIds
      .filter(id => emailBy.has(id))
      .map(id => {
        const p = profileBy.get(id)
        return {
          id,
          name: candidateNameFrom(p, formBy.get(id), emailBy.get(id)),
          email: user.isAdmin ? emailBy.get(id) ?? null : null,
          primarySkill: p?.primarySkill ?? null,
          yearsExp: p?.yearsExp ?? null,
          expectedSalary: p?.expectedSalary ?? null,
        }
      }),
    applications: matchedApps.map(a => ({
      id: a.id,
      candidateName: candidateNameFrom(profileBy.get(a.userId), a.formData, emailBy.get(a.userId)),
      job: a.job,
      status: a.status,
      statusLabel: APPLICATION_STATUS_LABELS_DASHBOARD[a.status] ?? a.status,
      appliedAt: iso(a.appliedAt),
    })),
  })
})

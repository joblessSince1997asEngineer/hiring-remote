import type { Interview, Job } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { sendEmail } from '@/lib/email-send'
import { forbidden, invalidState, validationError } from '../errors'
import type { AuthUser } from '../auth'
import { notifyAdmins, notifyUsers } from '../notify'
import { candidateNameFrom, interviewDto, interviewerIds, type InterviewPermissions } from '../serializers'
import { escapeHtml } from '../html'
import { INTERVIEW_TIME_ZONES } from '../constants'

type InterviewWithJob = Interview & { job: Job }

/**
 * Same rules as the website's Interviews screen:
 * - schedule: admins, or companies an admin allowed to schedule (pending or already scheduled interviews);
 * - mark complete: when scheduled — admins, panel members, or whoever requested it;
 *                  when completion was requested — admins or panel members;
 * - request completion: anyone else who can see a scheduled interview;
 * - cancel: admins, or whoever requested it, until it is completed.
 */
export function interviewPermissions(user: AuthUser, interview: Interview): InterviewPermissions {
  const panel = interviewerIds(interview)
  const onPanel = panel.includes(user.id)
  const isRequester = interview.requestedByUserId === user.id
  const s = interview.status

  const canMarkComplete =
    (s === 'scheduled' && (user.isAdmin || onPanel || isRequester)) ||
    (s === 'completion_requested' && (user.isAdmin || onPanel))

  return {
    canSchedule: user.canScheduleInterviews && (s === 'pending' || s === 'scheduled'),
    canMarkComplete,
    canRequestCompletion: s === 'scheduled' && !canMarkComplete,
    canCancel: ['pending', 'scheduled', 'completion_requested'].includes(s) && (user.isAdmin || isRequester),
  }
}

/** Adds candidate name/email, panel emails and permissions to a list of interviews. */
export async function serializeStaffInterviews(
  interviews: InterviewWithJob[],
  user: AuthUser,
  audience: 'company' | 'admin'
) {
  const candidateIds = [...new Set(interviews.map(i => i.candidateId))]
  const panelIds = [...new Set(interviews.flatMap(i => interviewerIds(i)))]
  const appIds = interviews.map(i => i.applicationId)

  const [users, profiles, apps] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: [...new Set([...candidateIds, ...panelIds])] } },
      select: { id: true, email: true },
    }),
    prisma.candidateProfile.findMany({
      where: { userId: { in: candidateIds } },
      select: { userId: true, fullName: true },
    }),
    prisma.application.findMany({ where: { id: { in: appIds } }, select: { id: true, formData: true } }),
  ])
  const emailBy = new Map(users.map(u => [u.id, u.email]))
  const profileBy = new Map(profiles.map(p => [p.userId, p]))
  const formBy = new Map(apps.map(a => [a.id, a.formData]))

  return interviews.map(i =>
    interviewDto(i, {
      audience,
      candidateName: candidateNameFrom(profileBy.get(i.candidateId), formBy.get(i.applicationId), emailBy.get(i.candidateId)),
      candidateEmail: emailBy.get(i.candidateId) ?? null,
      interviewers: interviewerIds(i).map(id => ({ id, email: emailBy.get(id) ?? null })),
      permissions: interviewPermissions(user, i),
    })
  )
}

/** People who can sit on an interview panel: admins, plus (for admins) every company user. */
export async function panelCandidates(user: AuthUser) {
  const roles = user.isAdmin ? ['admin', 'super_admin', 'recruiter'] : ['admin', 'super_admin']
  const rows = await prisma.roles.findMany({ where: { role: { in: roles } } })
  const ids = rows.map(r => r.user_id)
  if (!user.isAdmin && !ids.includes(user.id)) ids.push(user.id)
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, email: true },
    orderBy: { email: 'asc' },
  })
  const roleBy = new Map(rows.map(r => [r.user_id, r.role]))
  return users.map(u => ({ id: u.id, email: u.email, role: roleBy.get(u.id) ?? 'recruiter' }))
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** The website's labels (EST, PST, IST, ...) or any IANA name -> an IANA zone for formatting. */
export function ianaZone(tz: string): string | null {
  const known = INTERVIEW_TIME_ZONES.find(z => z.value === tz)
  if (known) return known.iana
  return isValidTimeZone(tz) ? tz : null
}

function formatWhen(date: Date, timeZone: string): string {
  const zone = ianaZone(timeZone)
  if (zone) return date.toLocaleString('en-US', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' })
  return date.toLocaleString('en-US', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }) + ' UTC'
}

export type ScheduleInput = {
  scheduledAt: Date
  timeZone: string
  videoLink: string
  notesForPanel: string | null
  notesForCandidate: string | null
  interviewerIds: string[]
}

/** Website: PUT /api/interviews. Sends the same panel invites, candidate email and bell notifications. */
export async function scheduleInterview(user: AuthUser, interview: InterviewWithJob, input: ScheduleInput) {
  if (!user.canScheduleInterviews) {
    throw forbidden('You do not have permission to schedule interviews. Ask an admin to enable it for your account.')
  }
  if (!['pending', 'scheduled'].includes(interview.status)) {
    throw invalidState(`This interview is ${interview.status} and can no longer be scheduled.`)
  }

  // Panel members must be real team members the scheduler is allowed to pick.
  const allowed = new Set((await panelCandidates(user)).map(p => p.id))
  const badIds = input.interviewerIds.filter(id => !allowed.has(id))
  if (badIds.length) {
    throw validationError({ interviewerIds: `These users cannot be on the panel: ${badIds.join(', ')}` })
  }

  const updated = await prisma.interview.update({
    where: { id: interview.id },
    data: {
      scheduledDate: input.scheduledAt,
      timeZone: input.timeZone,
      videoLink: input.videoLink,
      clientNotes: input.notesForPanel,
      candidateNotes: input.notesForCandidate,
      interviewers: input.interviewerIds,
      status: 'scheduled',
    },
    include: { job: true },
  })

  const jobTitle = interview.job?.title || 'the role'
  const when = formatWhen(input.scheduledAt, input.timeZone)

  // 1. Each panel member: email + bell
  const panelUsers = input.interviewerIds.length
    ? await prisma.user.findMany({ where: { id: { in: input.interviewerIds } }, select: { id: true, email: true } })
    : []
  const panelProfiles = panelUsers.length
    ? await prisma.candidateProfile.findMany({
        where: { userId: { in: panelUsers.map(u => u.id) } },
        select: { userId: true, fullName: true },
      })
    : []
  for (const member of panelUsers) {
    const name = panelProfiles.find(p => p.userId === member.id)?.fullName || member.email.split('@')[0]
    const rows = [
      { label: 'Role', value: escapeHtml(jobTitle) },
      { label: 'Date & Time', value: when, highlight: true },
      { label: 'Time Zone', value: escapeHtml(input.timeZone) },
    ]
    if (input.notesForPanel) rows.push({ label: 'Panel Notes', value: escapeHtml(input.notesForPanel) })
    await sendEmail({
      to: member.email,
      subject: `Interview Panel Invite — ${jobTitle}`,
      title: 'Interview Panel Invite',
      greeting: `Hi ${escapeHtml(name)},`,
      body: `You've been added to the interview panel for this role. Please review the details below.`,
      infoRows: rows,
      buttonText: 'Join Video Call',
      buttonUrl: input.videoLink,
    })
  }
  await notifyUsers(
    panelUsers.map(u => u.id),
    {
      type: 'interview_panel_invite',
      title: "You're on an interview panel",
      message: `${jobTitle} — ${when} (${input.timeZone})`,
      link: '/dashboard/interviews',
    }
  )

  // 2. Candidate: email + bell
  const [candidate, candidateProfile] = await Promise.all([
    prisma.user.findUnique({ where: { id: interview.candidateId }, select: { id: true, email: true } }),
    prisma.candidateProfile.findUnique({ where: { userId: interview.candidateId }, select: { fullName: true } }),
  ])
  if (candidate?.email) {
    const rows = [
      { label: 'Role', value: escapeHtml(jobTitle) },
      { label: 'Date & Time', value: when, highlight: true },
      { label: 'Time Zone', value: escapeHtml(input.timeZone) },
    ]
    if (input.notesForCandidate) rows.push({ label: 'Preparation Notes', value: escapeHtml(input.notesForCandidate) })
    await sendEmail({
      to: candidate.email,
      subject: `Your interview for ${jobTitle} is scheduled`,
      title: 'Interview Scheduled',
      greeting: `Hi ${escapeHtml(candidateProfile?.fullName || 'there')},`,
      body: `Your interview has been confirmed. Please review the details below and join at the scheduled time.`,
      infoRows: rows,
      buttonText: 'Join Video Call',
      buttonUrl: input.videoLink,
    })
    await notifyUsers([candidate.id], {
      type: 'interview_scheduled',
      title: 'Interview scheduled',
      message: `Your interview for ${jobTitle} is scheduled for ${when}.`,
      link: '/account',
    })
  }

  // 3. Whoever requested it
  if (interview.requestedByUserId && interview.requestedByUserId !== user.id) {
    await notifyUsers([interview.requestedByUserId], {
      type: 'interview_scheduled',
      title: 'Interview scheduled',
      message: `Interview for ${jobTitle} scheduled for ${when}.`,
      link: '/dashboard/interviews',
    })
  }

  return updated
}

/** Website: POST /api/interview-complete. Unlocks "Request Hire" for the company. */
export async function completeInterview(user: AuthUser, interview: InterviewWithJob) {
  if (interview.status === 'completed') throw invalidState('This interview is already completed.')
  if (!interviewPermissions(user, interview).canMarkComplete) {
    if (interview.status === 'scheduled') {
      throw forbidden('Only an admin, a panel member, or whoever requested this interview can mark it complete. Use request-completion instead.')
    }
    if (interview.status === 'completion_requested') {
      throw forbidden('Only an admin or a panel member can confirm this interview is complete.')
    }
    throw invalidState(`This interview is ${interview.status} and cannot be marked complete.`)
  }

  const updated = await prisma.interview.update({
    where: { id: interview.id },
    data: { status: 'completed' },
    include: { job: true },
  })

  const staff = new Set<string>(interviewerIds(interview))
  if (interview.requestedByUserId) staff.add(interview.requestedByUserId)
  const admins = await prisma.roles.findMany({ where: { role: 'admin' }, select: { user_id: true } })
  admins.forEach(a => staff.add(a.user_id))
  staff.delete(user.id)
  staff.delete(interview.candidateId)

  const message = 'The interview has been marked complete. Hire can now be requested.'
  await notifyUsers(staff, {
    type: 'interview_completed',
    title: 'Interview marked complete',
    message,
    link: '/dashboard/interviews',
  })
  if (interview.candidateId !== user.id) {
    await notifyUsers([interview.candidateId], {
      type: 'interview_completed',
      title: 'Interview marked complete',
      message,
      link: '/account',
    })
  }
  return updated
}

/** Website: POST /api/interview-request-complete. Asks an admin to confirm the interview happened. */
export async function requestInterviewCompletion(interview: InterviewWithJob) {
  if (interview.status !== 'scheduled') {
    throw invalidState(
      interview.status === 'completion_requested'
        ? 'Completion has already been requested for this interview.'
        : `Only a scheduled interview can be marked as done (this one is ${interview.status}).`
    )
  }

  const updated = await prisma.interview.update({
    where: { id: interview.id },
    data: { status: 'completion_requested' },
    include: { job: true },
  })

  await notifyAdmins({
    type: 'interview_completion_requested',
    title: 'Interview completion requested',
    message: 'Client marked an interview as done. Confirm to unlock hire.',
    link: '/dashboard/interviews',
  })
  return updated
}

/** Website: POST /api/interview-cancel. */
export async function cancelInterview(user: AuthUser, interview: InterviewWithJob) {
  if (interview.status === 'completed') throw invalidState('A completed interview cannot be cancelled.')
  if (interview.status === 'cancelled') throw invalidState('This interview is already cancelled.')
  if (!user.isAdmin && interview.requestedByUserId !== user.id) {
    throw forbidden('You can only cancel interviews you requested.')
  }

  const wasScheduled = interview.status === 'scheduled'
  const updated = await prisma.interview.update({
    where: { id: interview.id },
    data: { status: 'cancelled' },
    include: { job: true },
  })

  if (user.isAdmin) {
    if (interview.requestedByUserId && interview.requestedByUserId !== user.id) {
      await notifyUsers([interview.requestedByUserId], {
        type: 'interview_cancelled',
        title: 'Interview cancelled',
        message: 'An interview you requested has been cancelled by admin.',
        link: '/dashboard/interviews',
      })
    }
  } else {
    await notifyAdmins({
      type: 'interview_cancelled',
      title: 'Interview cancelled by client',
      message: 'A client cancelled their interview request.',
      link: '/dashboard/interviews',
    })
  }

  // The website does not tell the candidate; the API does when they already had a date.
  if (wasScheduled) {
    await notifyUsers([interview.candidateId], {
      type: 'interview_cancelled',
      title: 'Interview cancelled',
      message: `Your interview for ${interview.job?.title || 'the role'} has been cancelled.`,
      link: '/account',
    })
  }
  return updated
}

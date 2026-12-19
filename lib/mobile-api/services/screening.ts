import type { Application, Job, ScreeningQuestion } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { invalidState, validationError } from '../errors'
import type { AuthUser } from '../auth'
import { SCREENING_RULES, VIDEO_CONTENT_TYPES } from '../constants'
import { notifyAdmins, notifyUsers } from '../notify'
import { iso, screeningDto, screeningQuestionDto } from '../serializers'
import { createScreeningUploadUrl, listScreeningFiles, signScreeningVideo } from '../storage'

/**
 * One-way video screening, same flow as the website:
 *  1. admin defines up to 10 questions for a job (15–300 s each);
 *  2. admin invites an applicant -> screeningStatus "pending";
 *  3. candidate records one video per question, uploads each file straight to
 *     storage with a signed upload URL, then submits -> "submitted";
 *  4. admin watches the videos and approves or rejects.
 */

type AppWithJob = Application & { job: Job }

const ALLOWED_EXT = SCREENING_RULES.allowedVideoExtensions as readonly string[]

export const questionsForJob = (jobId: string) =>
  prisma.screeningQuestion.findMany({ where: { jobId }, orderBy: { order: 'asc' } })

/** GET /candidate/applications/{id}/screening */
export async function candidateScreeningView(app: AppWithJob) {
  const questions = app.screeningStatus === 'pending' ? await questionsForJob(app.jobId) : []
  return {
    applicationId: app.id,
    job: { id: app.job.id, title: app.job.title, company: app.job.company },
    ...screeningDto(app, 'candidate'),
    questions: questions.map(screeningQuestionDto),
    rules: SCREENING_RULES,
  }
}

/** Website: POST /api/screening/upload-url. */
export async function createUploadUrl(app: AppWithJob, input: { questionId: string; fileExtension: string }) {
  if (app.screeningStatus !== 'pending') {
    throw invalidState('There is no video screening waiting for you on this application.')
  }
  const ext = input.fileExtension.toLowerCase().replace(/^\./, '')
  if (!ALLOWED_EXT.includes(ext)) {
    throw validationError({ fileExtension: `Use one of: ${ALLOWED_EXT.join(', ')}.` })
  }
  const question = await prisma.screeningQuestion.findUnique({ where: { id: input.questionId } })
  if (!question || question.jobId !== app.jobId) {
    throw validationError({ questionId: 'This question is not part of this screening.' })
  }

  const path = `${app.id}/${question.id}.${ext}`
  const upload = await createScreeningUploadUrl(path)
  return {
    questionId: question.id,
    path: upload.path,
    uploadUrl: upload.uploadUrl,
    method: 'PUT' as const,
    headers: { 'Content-Type': VIDEO_CONTENT_TYPES[ext] ?? 'application/octet-stream' },
    /** Supabase signed upload URLs are valid for 2 hours. */
    expiresInSeconds: 7200,
  }
}

export type ScreeningAnswer = { questionId: string; path: string; durationSeconds: number; tabSwitches: number }

/** Reads `responses: [{ questionId, path, durationSeconds, tabSwitches }]`. */
export function readScreeningAnswers(raw: unknown): ScreeningAnswer[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw validationError({ responses: 'Send one response per question.' })
  }
  if (raw.length > SCREENING_RULES.maxQuestionsPerJob) {
    throw validationError({ responses: `At most ${SCREENING_RULES.maxQuestionsPerJob} responses.` })
  }
  const errors: Record<string, string> = {}
  const out: ScreeningAnswer[] = []
  raw.forEach((item, i) => {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const questionId = typeof r.questionId === 'string' ? r.questionId : ''
    const path = typeof r.path === 'string' ? r.path : ''
    const duration = Number(r.durationSeconds ?? r.duration ?? 0)
    const tabSwitches = Number(r.tabSwitches ?? 0)
    if (!questionId) errors[`responses[${i}].questionId`] = 'questionId is required.'
    if (!path) errors[`responses[${i}].path`] = 'path is required (the path returned by upload-url).'
    if (!Number.isFinite(duration) || duration < 0) errors[`responses[${i}].durationSeconds`] = 'Must be a number of seconds.'
    if (!Number.isInteger(tabSwitches) || tabSwitches < 0 || tabSwitches > 1000) {
      errors[`responses[${i}].tabSwitches`] = 'Must be a whole number.'
    }
    out.push({ questionId, path, durationSeconds: Math.round(duration), tabSwitches })
  })
  if (Object.keys(errors).length) throw validationError(errors)
  return out
}

/** Website: POST /api/screening/submit — plus checks that every video was really uploaded. */
export async function submitScreening(app: AppWithJob, answers: ScreeningAnswer[]) {
  if (app.screeningStatus !== 'pending') {
    throw invalidState('There is no video screening waiting for you on this application.')
  }

  const questions = await questionsForJob(app.jobId)
  const byId = new Map<string, ScreeningQuestion>(questions.map(q => [q.id, q]))
  const seen = new Set<string>()
  const errors: Record<string, string> = {}

  answers.forEach((a, i) => {
    const q = byId.get(a.questionId)
    if (!q) {
      errors[`responses[${i}].questionId`] = 'This question is not part of this screening.'
      return
    }
    if (seen.has(a.questionId)) errors[`responses[${i}].questionId`] = 'Each question can be answered only once.'
    seen.add(a.questionId)
    const match = /^([^/]+)\/([^/.]+)\.([a-z0-9]+)$/.exec(a.path)
    if (!match || match[1] !== app.id || match[2] !== q.id || !ALLOWED_EXT.includes(match[3])) {
      errors[`responses[${i}].path`] = 'Use the path returned by upload-url for this question.'
    }
    // A little slack for recorder start/stop latency.
    if (a.durationSeconds > q.timeLimit + 5) {
      errors[`responses[${i}].durationSeconds`] = `This answer can be at most ${q.timeLimit} seconds.`
    }
  })
  const missing = questions.filter(q => !seen.has(q.id))
  if (missing.length) {
    errors.responses = `Answer every question before submitting (${missing.length} missing).`
  }
  if (Object.keys(errors).length) throw validationError(errors, 'Some screening answers are missing or invalid.')

  const uploaded = await listScreeningFiles(app.id)
  const notUploaded = answers.filter(a => !uploaded.has(a.path))
  if (notUploaded.length) {
    throw validationError(
      Object.fromEntries(notUploaded.map(a => [`video:${a.questionId}`, 'The video for this question has not finished uploading.'])),
      'Some videos have not been uploaded yet.'
    )
  }

  await prisma.$transaction([
    ...answers.map(a =>
      prisma.screeningResponse.upsert({
        where: { applicationId_questionId: { applicationId: app.id, questionId: a.questionId } },
        create: {
          applicationId: app.id,
          questionId: a.questionId,
          videoUrl: a.path,
          duration: a.durationSeconds,
          tabSwitches: a.tabSwitches,
        },
        update: { videoUrl: a.path, duration: a.durationSeconds, tabSwitches: a.tabSwitches, submittedAt: new Date() },
      })
    ),
    prisma.application.update({
      where: { id: app.id },
      data: { screeningStatus: 'submitted', screeningSubmittedAt: new Date() },
    }),
  ])

  // The website notifies users with the role "admin" only.
  await notifyAdmins(
    {
      type: 'screening_submitted',
      title: 'Screening submitted',
      message: `A candidate submitted a video screening for "${app.job?.title || 'a role'}". Review when ready.`,
      link: '/dashboard/screenings',
    },
    { roles: ['admin'] }
  )
}

// ── Admin ───────────────────────────────────────────────────────────────────

/** Website: POST /api/screening/start. */
export async function inviteToScreening(app: AppWithJob) {
  const count = await prisma.screeningQuestion.count({ where: { jobId: app.jobId } })
  if (count === 0) {
    throw invalidState('No screening questions are defined for this job. Add them first.')
  }
  if (app.screeningStatus && app.screeningStatus !== 'rejected') {
    throw invalidState(`Screening is already ${app.screeningStatus}.`)
  }

  const updated = await prisma.application.update({
    where: { id: app.id },
    data: {
      screeningStatus: 'pending',
      screeningStartedAt: new Date(),
      screeningSubmittedAt: null,
      screeningReviewedAt: null,
      screeningReviewedBy: null,
      screeningNotes: null,
    },
    include: { job: true },
  })

  await notifyUsers([app.userId], {
    type: 'screening_invite',
    title: 'Video screening requested',
    message: `Please complete a short video screening for "${app.job?.title || 'a role'}". Takes ~5 minutes.`,
    link: '/account',
  })
  return updated
}

/** Admin view of a screening, with a playable link (1 hour) for each answer. */
export async function adminScreeningView(app: AppWithJob) {
  const [questions, responses] = await Promise.all([
    questionsForJob(app.jobId),
    prisma.screeningResponse.findMany({ where: { applicationId: app.id } }),
  ])
  const byQuestion = new Map(responses.map(r => [r.questionId, r]))
  const answers = await Promise.all(
    questions.map(async q => {
      const r = byQuestion.get(q.id)
      return {
        question: screeningQuestionDto(q),
        response: r
          ? {
              id: r.id,
              durationSeconds: r.duration,
              tabSwitches: r.tabSwitches,
              submittedAt: iso(r.submittedAt),
              videoUrl: await signScreeningVideo(r.videoUrl),
              videoUrlExpiresIn: 3600,
            }
          : null,
      }
    })
  )
  return {
    applicationId: app.id,
    job: { id: app.job.id, title: app.job.title, company: app.job.company },
    ...screeningDto(app, 'staff'),
    answers,
  }
}

/** Website: POST /api/screening/review. */
export async function reviewScreening(admin: AuthUser, app: AppWithJob, input: { decision: 'approved' | 'rejected'; notes: string | null }) {
  if (app.screeningStatus !== 'submitted') {
    throw invalidState(`Cannot review — the screening is "${app.screeningStatus ?? 'not started'}".`)
  }
  const updated = await prisma.application.update({
    where: { id: app.id },
    data: {
      screeningStatus: input.decision,
      screeningReviewedAt: new Date(),
      screeningReviewedBy: admin.id,
      screeningNotes: input.notes,
    },
    include: { job: true },
  })

  const title = app.job?.title || 'the role'
  await notifyUsers([app.userId], {
    type: input.decision === 'approved' ? 'screening_approved' : 'screening_rejected',
    title: input.decision === 'approved' ? 'Screening passed ✓' : 'Screening update',
    message:
      input.decision === 'approved'
        ? `Your video screening for "${title}" was approved. We'll contact you about the next step.`
        : `Your video screening for "${title}" was not selected to move forward. Thank you for your time.`,
    link: '/account',
  })
  return updated
}

/** Website: PUT /api/screening/questions — full replace, blocked once anyone has answered. */
export async function replaceScreeningQuestions(
  jobId: string,
  questions: { id?: string; question: string; timeLimit: number }[]
) {
  const existing = await prisma.screeningQuestion.findMany({ where: { jobId }, select: { id: true } })
  const existingIds = existing.map(q => q.id)
  if (existingIds.length) {
    const responses = await prisma.screeningResponse.count({ where: { questionId: { in: existingIds } } })
    if (responses > 0) {
      throw invalidState('Questions cannot be edited because candidates have already submitted answers for this job.')
    }
  }

  const keepIds = questions.map(q => q.id).filter((x): x is string => !!x && existingIds.includes(x))
  await prisma.$transaction([
    prisma.screeningQuestion.deleteMany({ where: { jobId, id: { notIn: keepIds } } }),
    ...questions.map((q, index) =>
      q.id && existingIds.includes(q.id)
        ? prisma.screeningQuestion.update({ where: { id: q.id }, data: { question: q.question, timeLimit: q.timeLimit, order: index } })
        : prisma.screeningQuestion.create({ data: { jobId, question: q.question, timeLimit: q.timeLimit, order: index } })
    ),
  ])
  return questionsForJob(jobId)
}

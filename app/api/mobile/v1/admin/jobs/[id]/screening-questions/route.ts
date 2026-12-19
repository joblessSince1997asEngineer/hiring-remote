import { ADMIN, authRoute, ok, readJson } from '@/lib/mobile-api/http'
import { validationError } from '@/lib/mobile-api/errors'
import { SCREENING_RULES } from '@/lib/mobile-api/constants'
import { screeningQuestionDto } from '@/lib/mobile-api/serializers'
import { loadJobForStaff } from '@/lib/mobile-api/services/scope'
import { questionsForJob, replaceScreeningQuestions } from '@/lib/mobile-api/services/screening'

/** GET /api/mobile/v1/admin/jobs/{id}/screening-questions — in order. */
export const GET = authRoute<{ id: string }>(ADMIN, async ({ params, user }) => {
  const job = await loadJobForStaff(user, params.id)
  return ok((await questionsForJob(job.id)).map(screeningQuestionDto))
})

/**
 * PUT /api/mobile/v1/admin/jobs/{id}/screening-questions
 * body: { "questions": [ { "id": "keep-existing-id (optional)", "question": "...", "timeLimit": 60 }, ... ] }
 * Replaces the whole list (order = array order). Up to 10 questions, 15–300
 * seconds each. Not allowed once a candidate has submitted answers for this job.
 */
export const PUT = authRoute<{ id: string }>(ADMIN, async ({ req, params, user }) => {
  const job = await loadJobForStaff(user, params.id)
  const body = await readJson(req)
  const raw = body.questions
  if (!Array.isArray(raw)) throw validationError({ questions: 'questions must be an array.' })
  if (raw.length > SCREENING_RULES.maxQuestionsPerJob) {
    throw validationError({ questions: `At most ${SCREENING_RULES.maxQuestionsPerJob} questions per job.` })
  }
  const errors: Record<string, string> = {}
  const questions = raw.map((item, i) => {
    const q = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const text = typeof q.question === 'string' ? q.question.trim() : ''
    const timeLimit = Number(q.timeLimit)
    if (!text) errors[`questions[${i}].question`] = 'Question text is required.'
    else if (text.length > 500) errors[`questions[${i}].question`] = 'At most 500 characters.'
    if (!Number.isInteger(timeLimit) || timeLimit < SCREENING_RULES.minTimeLimitSeconds || timeLimit > SCREENING_RULES.maxTimeLimitSeconds) {
      errors[`questions[${i}].timeLimit`] = `Time limit must be ${SCREENING_RULES.minTimeLimitSeconds}–${SCREENING_RULES.maxTimeLimitSeconds} seconds.`
    }
    return { id: typeof q.id === 'string' && q.id ? q.id : undefined, question: text, timeLimit }
  })
  if (Object.keys(errors).length) throw validationError(errors)
  const saved = await replaceScreeningQuestions(job.id, questions)
  return ok(saved.map(screeningQuestionDto))
})

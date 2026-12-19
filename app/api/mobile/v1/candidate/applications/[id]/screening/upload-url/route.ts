import { authRoute, CANDIDATE, enforceLimit, HOUR_MS, ok, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { loadApplicationForCandidate } from '@/lib/mobile-api/services/scope'
import { createUploadUrl } from '@/lib/mobile-api/services/screening'

/**
 * POST /api/mobile/v1/candidate/applications/{id}/screening/upload-url
 * body: { "questionId": "...", "fileExtension": "mp4" }   (mp4, mov, webm or m4v)
 * Returns a one-time URL. Upload the video with an HTTP PUT of the raw file
 * bytes to uploadUrl, with the Content-Type from `headers`. Asking again for
 * the same question replaces the earlier video (the website allows one retake).
 */
export const POST = authRoute<{ id: string }>(CANDIDATE, async ({ req, params, user }) => {
  await enforceLimit(`mobile-screening-upload:${user.id}`, 40, HOUR_MS, 'Too many upload requests.')
  const app = await loadApplicationForCandidate(user, params.id)
  const f = new Fields(await readJson(req))
  const questionId = f.id('questionId', { label: 'questionId' })
  const fileExtension = f.string('fileExtension', { required: true, max: 5, label: 'fileExtension' })
  f.assert()
  return ok(await createUploadUrl(app, { questionId: questionId!, fileExtension: fileExtension! }))
})

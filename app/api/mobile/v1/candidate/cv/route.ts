import { prisma } from '@/lib/prisma'
import { ApiError, notFound } from '@/lib/mobile-api/errors'
import { authRoute, CANDIDATE, enforceLimit, HOUR_MS, ok, readFormData } from '@/lib/mobile-api/http'
import { CV_MAX_BYTES } from '@/lib/mobile-api/constants'
import { cvDisplayName, freshCvUrl, uploadCv } from '@/lib/mobile-api/storage'

/** GET /api/mobile/v1/candidate/cv — a download link (valid 1 hour) for your saved CV. */
export const GET = authRoute(CANDIDATE, async ({ user }) => {
  const profile = await prisma.candidateProfile.findUnique({ where: { userId: user.id }, select: { cvUrl: true } })
  const link = await freshCvUrl(profile?.cvUrl)
  if (!link) throw notFound('CV')
  return ok({ fileName: cvDisplayName(profile?.cvUrl), url: link.url, expiresIn: link.expiresIn })
})

/**
 * POST /api/mobile/v1/candidate/cv
 * multipart/form-data with field "file": a PDF up to 4 MB. Saved on your profile
 * and attached to the applications you send afterwards. Earlier applications keep their CV.
 */
export const POST = authRoute(CANDIDATE, async ({ req, user }) => {
  await enforceLimit(`mobile-cv-upload:${user.id}`, 20, HOUR_MS, 'Too many uploads.')
  const form = await readFormData(req)
  const file = form.get('file')
  if (!file || typeof file === 'string') {
    throw new ApiError(422, 'VALIDATION_ERROR', 'Attach the CV as the "file" field.', { fields: { file: 'A PDF file is required.' } })
  }
  const isPdf = file.type === 'application/pdf' || (!file.type && file.name.toLowerCase().endsWith('.pdf'))
  if (!isPdf) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Only PDF files are allowed.', { fields: { file: 'Only PDF files are allowed.' } })
  }
  if (file.size > CV_MAX_BYTES) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'File too large. Max 4 MB allowed.', { fields: { file: 'Max 4 MB.' } })
  }
  const head = Buffer.from(await file.slice(0, 5).arrayBuffer()).toString('latin1')
  if (head !== '%PDF-') {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'This file is not a valid PDF.', { fields: { file: 'Not a valid PDF.' } })
  }

  const { signedUrl } = await uploadCv(file)
  // Stored as a signed URL, exactly like the website does, so both read it the same way.
  await prisma.candidateProfile.upsert({
    where: { userId: user.id },
    create: { userId: user.id, cvUrl: signedUrl },
    update: { cvUrl: signedUrl },
  })
  return ok({ fileName: cvDisplayName(signedUrl), url: signedUrl, expiresIn: 3600 }, { status: 201 })
})

/** DELETE /api/mobile/v1/candidate/cv — removes the CV from your profile (applications already sent keep theirs). */
export const DELETE = authRoute(CANDIDATE, async ({ user }) => {
  await prisma.candidateProfile.updateMany({ where: { userId: user.id }, data: { cvUrl: null } })
  return ok({ removed: true })
})

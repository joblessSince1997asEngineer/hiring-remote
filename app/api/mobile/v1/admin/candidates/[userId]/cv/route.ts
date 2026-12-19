import { prisma } from '@/lib/prisma'
import { notFound } from '@/lib/mobile-api/errors'
import { ADMIN, authRoute, ok } from '@/lib/mobile-api/http'
import { isValidId } from '@/lib/mobile-api/validate'
import { cvDisplayName, freshCvUrl } from '@/lib/mobile-api/storage'

/** GET /api/mobile/v1/admin/candidates/{userId}/cv — the CV on the candidate's profile (link valid 1 hour). */
export const GET = authRoute<{ userId: string }>(ADMIN, async ({ params }) => {
  if (!isValidId(params.userId)) throw notFound('CV')
  const profile = await prisma.candidateProfile.findUnique({ where: { userId: params.userId }, select: { cvUrl: true } })
  const link = await freshCvUrl(profile?.cvUrl)
  if (!link) throw notFound('CV')
  return ok({ fileName: cvDisplayName(profile?.cvUrl), url: link.url, expiresIn: link.expiresIn })
})

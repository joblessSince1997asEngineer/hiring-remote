import { prisma } from '@/lib/prisma'
import { ApiError } from '@/lib/mobile-api/errors'
import { authRoute, CANDIDATE, enforceLimit, HOUR_MS, ok, readFormData } from '@/lib/mobile-api/http'
import { IMAGE_MAX_BYTES, IMAGE_TYPES } from '@/lib/mobile-api/constants'
import { profileDto } from '@/lib/mobile-api/serializers'
import { uploadPublicImage } from '@/lib/mobile-api/storage'

/**
 * POST /api/mobile/v1/candidate/avatar
 * multipart/form-data with field "file": PNG, JPEG, WebP or GIF up to 4 MB.
 * Sets the profile photo (profile.avatarUrl, a public link).
 */
export const POST = authRoute(CANDIDATE, async ({ req, user }) => {
  await enforceLimit(`mobile-avatar-upload:${user.id}`, 20, HOUR_MS, 'Too many uploads.')
  const form = await readFormData(req)
  const file = form.get('file')
  if (!file || typeof file === 'string') {
    throw new ApiError(422, 'VALIDATION_ERROR', 'Attach the image as the "file" field.', { fields: { file: 'An image is required.' } })
  }
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use a PNG, JPEG, WebP or GIF image.', { fields: { file: 'Unsupported image type.' } })
  }
  if (file.size > IMAGE_MAX_BYTES) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Image too large. Max 4 MB allowed.', { fields: { file: 'Max 4 MB.' } })
  }

  const avatarUrl = await uploadPublicImage(file)
  const profile = await prisma.candidateProfile.upsert({
    where: { userId: user.id },
    create: { userId: user.id, avatarUrl },
    update: { avatarUrl },
  })
  return ok(profileDto(user.id, profile), { status: 201 })
})

/** DELETE /api/mobile/v1/candidate/avatar — removes the profile photo. */
export const DELETE = authRoute(CANDIDATE, async ({ user }) => {
  await prisma.candidateProfile.updateMany({ where: { userId: user.id }, data: { avatarUrl: null } })
  return ok({ removed: true })
})

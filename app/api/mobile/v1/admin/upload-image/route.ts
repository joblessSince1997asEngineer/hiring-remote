import { ApiError } from '@/lib/mobile-api/errors'
import { ADMIN, authRoute, enforceLimit, HOUR_MS, ok, readFormData } from '@/lib/mobile-api/http'
import { IMAGE_MAX_BYTES, IMAGE_TYPES } from '@/lib/mobile-api/constants'
import { uploadPublicImage } from '@/lib/mobile-api/storage'

/**
 * POST /api/mobile/v1/admin/upload-image
 * multipart/form-data with "file" (PNG, JPEG, WebP or GIF, max 4 MB).
 * Returns a public URL to use in website content or team member photos.
 */
export const POST = authRoute(ADMIN, async ({ req, user }) => {
  await enforceLimit(`mobile-image-upload:${user.id}`, 60, HOUR_MS, 'Too many uploads.')
  const form = await readFormData(req)
  const file = form.get('file')
  if (!file || typeof file === 'string') {
    throw new ApiError(422, 'VALIDATION_ERROR', 'Attach the image as the "file" field.', { fields: { file: 'An image is required.' } })
  }
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Only PNG, JPG, WEBP, or GIF allowed.', { fields: { file: 'Unsupported image type.' } })
  }
  if (file.size > IMAGE_MAX_BYTES) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'File too large (max 4 MB).', { fields: { file: 'Max 4 MB.' } })
  }
  return ok({ url: await uploadPublicImage(file) }, { status: 201 })
})

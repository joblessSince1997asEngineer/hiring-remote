import { prisma } from '@/lib/prisma'
import { CONTENT_DEFAULTS } from '@/lib/content-defaults'
import { validationError } from '@/lib/mobile-api/errors'
import { ADMIN, authRoute, ok, readJson } from '@/lib/mobile-api/http'

/**
 * PUT /api/mobile/v1/admin/content
 * body: { "updates": { "about.title": "New title", ... } }
 * Edits website texts (keys from GET /api/mobile/v1/content). Unknown keys are refused.
 */
export const PUT = authRoute(ADMIN, async ({ req }) => {
  const body = await readJson(req)
  const updates = body.updates
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    throw validationError({ updates: 'Send an object of key -> text.' })
  }
  const entries = Object.entries(updates as Record<string, unknown>)
  const errors: Record<string, string> = {}
  if (entries.length === 0) errors.updates = 'Nothing to update.'
  if (entries.length > 200) errors.updates = 'At most 200 keys per request.'
  // Known keys: the website's defaults plus anything already saved by the website CMS.
  const saved = new Set(
    (await prisma.siteContent.findMany({ where: { key: { in: entries.map(([k]) => k) } }, select: { key: true } })).map(r => r.key)
  )
  for (const [key, value] of entries) {
    if (!(key in CONTENT_DEFAULTS) && !saved.has(key)) errors[key] = 'Unknown content key.'
    else if (typeof value !== 'string') errors[key] = 'Must be text.'
    else if (value.length > 20000) errors[key] = 'Too long (max 20,000 characters).'
  }
  if (Object.keys(errors).length) throw validationError(errors)

  await prisma.$transaction(
    entries.map(([key, value]) =>
      prisma.siteContent.upsert({ where: { key }, create: { key, value: value as string }, update: { value: value as string } })
    )
  )
  return ok({ updated: entries.length })
})

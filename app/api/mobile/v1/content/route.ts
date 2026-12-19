import { prisma } from '@/lib/prisma'
import { CONTENT_DEFAULTS } from '@/lib/content-defaults'
import { ok, publicRoute, query } from '@/lib/mobile-api/http'

/**
 * GET /api/mobile/v1/content?prefix=about.
 * Website texts edited in the admin CMS (about page, home page, ...), merged
 * with the website's built-in defaults. Keys look like "about.title".
 */
export const GET = publicRoute(async ({ req }) => {
  const prefix = query(req).get('prefix') || ''
  const rows = await prisma.siteContent.findMany(prefix ? { where: { key: { startsWith: prefix } } } : undefined)
  const content: Record<string, string> = {}
  for (const [key, value] of Object.entries(CONTENT_DEFAULTS)) if (key.startsWith(prefix)) content[key] = value
  for (const r of rows) content[r.key] = r.value
  return ok({ content })
})

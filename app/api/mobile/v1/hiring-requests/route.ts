import { created, enforceLimit, HOUR_MS, optionalAuthRoute, readJson } from '@/lib/mobile-api/http'
import { hiringRequestDto } from '@/lib/mobile-api/serializers'
import { createHiringRequest, readHiringRequest } from '@/lib/mobile-api/services/hiring-requests'

/**
 * POST /api/mobile/v1/hiring-requests
 * The website's "Start Hiring" form. Works signed out; when a company is signed
 * in, the request is linked to its account (see GET /company/hiring-requests).
 */
export const POST = optionalAuthRoute(async ({ req, ip, user }) => {
  await enforceLimit(`mobile-hiring-request:${user?.id ?? ip}`, 5, HOUR_MS, 'Too many hiring requests.')
  const input = readHiringRequest(await readJson(req))
  const saved = await createHiringRequest(user, input)
  return created(hiringRequestDto(saved))
})

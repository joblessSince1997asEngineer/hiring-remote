import { ok, publicRoute, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { refreshSession } from '@/lib/mobile-api/auth'
import { authUserDto } from '@/lib/mobile-api/serializers'

/**
 * POST /api/mobile/v1/auth/refresh   body: { "refreshToken": "..." }
 * Returns a new access token AND a new refresh token; store both.
 * 401 (INVALID_TOKEN) means the session is over: send the user to the login screen.
 */
export const POST = publicRoute(async ({ req }) => {
  const body = await readJson(req)
  const f = new Fields(body)
  const refreshToken = f.string('refreshToken', { required: true, max: 4096, label: 'refreshToken' })
  f.assert()

  const { user, tokens } = await refreshSession(refreshToken!)
  return ok({ user: authUserDto(user), tokens })
})

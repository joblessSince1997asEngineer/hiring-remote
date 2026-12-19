import { ok, publicRoute } from '@/lib/mobile-api/http'

/**
 * POST /api/mobile/v1/auth/logout
 * Tokens are stateless, so logging out means deleting them from the device.
 * This endpoint always succeeds; it exists so apps have one place to call.
 * To end the sessions on every device, use POST /auth/logout-all.
 */
export const POST = publicRoute(async () => ok({ loggedOut: true }))

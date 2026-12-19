import { prisma } from '@/lib/prisma'
import { query, ok, publicRoute } from '@/lib/mobile-api/http'
import { serviceUnavailable } from '@/lib/mobile-api/errors'

/**
 * GET /api/mobile/v1/health          -> the API is up
 * GET /api/mobile/v1/health?deep=1   -> also checks the database
 */
export const GET = publicRoute(async ({ req }) => {
  let database: 'ok' | 'skipped' = 'skipped'
  if (query(req).get('deep') === '1') {
    try {
      await prisma.$queryRaw`SELECT 1`
      database = 'ok'
    } catch (err) {
      console.error('[mobile-api] health check: database unreachable', err)
      throw serviceUnavailable('The database is not reachable.')
    }
  }
  return ok({ status: 'ok', apiVersion: 1, database, time: new Date().toISOString() })
})

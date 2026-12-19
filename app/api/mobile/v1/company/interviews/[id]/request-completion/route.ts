import { requestCompletionRoute } from '@/lib/mobile-api/handlers/staff'

/** POST /api/mobile/v1/company/interviews/{id}/request-completion — asks an admin to confirm it took place. */
export const POST = requestCompletionRoute('company')

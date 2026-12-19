import { requestCompletionRoute } from '@/lib/mobile-api/handlers/staff'

/** POST /api/mobile/v1/admin/interviews/{id}/request-completion */
export const POST = requestCompletionRoute('admin')

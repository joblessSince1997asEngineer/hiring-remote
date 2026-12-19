import { listInterviews } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/admin/interviews?status=&upcoming=true&mine=true&stale=true&jobId=&page=&pageSize= */
export const GET = listInterviews('admin')

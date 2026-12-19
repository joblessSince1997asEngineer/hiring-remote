import { listInterviews } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/company/interviews?status=&upcoming=true&mine=true&jobId=&page=&pageSize= */
export const GET = listInterviews('company')

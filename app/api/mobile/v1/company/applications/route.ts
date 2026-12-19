import { listApplications } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/company/applications?jobId=&status=&page=&pageSize= — applications to your jobs. */
export const GET = listApplications('company')

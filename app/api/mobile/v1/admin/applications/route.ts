import { listApplications } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/admin/applications?jobId=&status=&screeningStatus=&candidateId=&page=&pageSize= */
export const GET = listApplications('admin')

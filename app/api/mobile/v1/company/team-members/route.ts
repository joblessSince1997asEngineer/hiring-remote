import { listPanelMembers } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/company/team-members — who you can put on an interview panel. */
export const GET = listPanelMembers('company')

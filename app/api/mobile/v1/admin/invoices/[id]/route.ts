import { getInvoice } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/admin/invoices/{id} */
export const GET = getInvoice('admin')

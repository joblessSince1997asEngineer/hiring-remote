import { getInvoice } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/company/invoices/{id} — with payment instructions while unpaid. */
export const GET = getInvoice('company')

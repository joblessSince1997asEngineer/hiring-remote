import { listInvoices } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/company/invoices?status=pending|paid|cancelled — your placement invoices. */
export const GET = listInvoices('company')

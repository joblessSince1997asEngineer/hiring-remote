import { listInvoices } from '@/lib/mobile-api/handlers/staff'

/** GET /api/mobile/v1/admin/invoices?status=pending|paid|cancelled&page=&pageSize= — all invoices. */
export const GET = listInvoices('admin')

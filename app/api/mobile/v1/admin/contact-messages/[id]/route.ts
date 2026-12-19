import { prisma } from '@/lib/prisma'
import { notFound } from '@/lib/mobile-api/errors'
import { ADMIN, authRoute, ok, readJson } from '@/lib/mobile-api/http'
import { Fields, isValidId } from '@/lib/mobile-api/validate'
import { contactMessageDto } from '@/lib/mobile-api/serializers'

/** PATCH /api/mobile/v1/admin/contact-messages/{id}   body: { "read": true } */
export const PATCH = authRoute<{ id: string }>(ADMIN, async ({ req, params }) => {
  if (!isValidId(params.id)) throw notFound('Message')
  const f = new Fields(await readJson(req))
  const read = f.boolean('read', { required: true, label: 'read' })
  f.assert()
  const existing = await prisma.contactMessage.findUnique({ where: { id: params.id } })
  if (!existing) throw notFound('Message')
  const updated = await prisma.contactMessage.update({ where: { id: existing.id }, data: { read: read! } })
  return ok(contactMessageDto(updated))
})

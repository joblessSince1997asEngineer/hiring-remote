import { prisma } from '@/lib/prisma'
import { notFound } from '@/lib/mobile-api/errors'
import { ADMIN, authRoute, ok, readJson } from '@/lib/mobile-api/http'
import { Fields, isValidId } from '@/lib/mobile-api/validate'
import { teamMemberDto } from '@/lib/mobile-api/serializers'

async function load(id: string) {
  if (!isValidId(id)) throw notFound('Team member')
  const member = await prisma.teamMember.findUnique({ where: { id } })
  if (!member) throw notFound('Team member')
  return member
}

/** PATCH /api/mobile/v1/admin/website-team/{id} — any of: name, role, bio, imageUrl (null clears), order, active */
export const PATCH = authRoute<{ id: string }>(ADMIN, async ({ req, params }) => {
  const member = await load(params.id)
  const f = new Fields(await readJson(req))
  const name = f.string('name', { max: 120, label: 'Name' })
  const role = f.string('role', { max: 120, label: 'Role' })
  const bio = f.string('bio', { max: 2000, multiline: true, label: 'Bio' })
  const imageUrl = f.url('imageUrl', { label: 'Image URL', allowPath: true })
  const order = f.int('order', { min: 0, max: 10000, label: 'Order' })
  const active = f.boolean('active', { label: 'Active' })
  for (const [k, v] of Object.entries({ name, role, bio })) if (v === null) f.fail(k, `${k} cannot be empty.`)
  f.assert()
  const updated = await prisma.teamMember.update({
    where: { id: member.id },
    data: {
      ...(name ? { name } : {}),
      ...(role ? { role } : {}),
      ...(bio ? { bio } : {}),
      ...(imageUrl !== undefined ? { imageUrl } : {}),
      ...(typeof order === 'number' ? { order } : {}),
      ...(typeof active === 'boolean' ? { active } : {}),
    },
  })
  return ok(teamMemberDto(updated))
})

/** DELETE /api/mobile/v1/admin/website-team/{id} */
export const DELETE = authRoute<{ id: string }>(ADMIN, async ({ params }) => {
  const member = await load(params.id)
  await prisma.teamMember.delete({ where: { id: member.id } })
  return ok({ deleted: true })
})

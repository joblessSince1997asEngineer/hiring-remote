import { prisma } from '@/lib/prisma'
import { ADMIN, authRoute, created, ok, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { teamMemberDto } from '@/lib/mobile-api/serializers'

/** GET /api/mobile/v1/admin/website-team — all "Our team" entries, including hidden ones. */
export const GET = authRoute(ADMIN, async () => {
  const members = await prisma.teamMember.findMany({ orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] })
  return ok(members.map(teamMemberDto))
})

/** POST /api/mobile/v1/admin/website-team   body: { name, role, bio, imageUrl?, order?, active? } */
export const POST = authRoute(ADMIN, async ({ req }) => {
  const f = new Fields(await readJson(req))
  const name = f.string('name', { required: true, max: 120, label: 'Name' })
  const role = f.string('role', { required: true, max: 120, label: 'Role' })
  const bio = f.string('bio', { required: true, max: 2000, multiline: true, label: 'Bio' })
  const imageUrl = f.url('imageUrl', { label: 'Image URL', allowPath: true })
  const order = f.int('order', { min: 0, max: 10000, label: 'Order' })
  const active = f.boolean('active', { label: 'Active' })
  f.assert()
  const member = await prisma.teamMember.create({
    data: { name: name!, role: role!, bio: bio!, imageUrl: imageUrl ?? null, order: order ?? 0, active: active !== false },
  })
  return created(teamMemberDto(member))
})

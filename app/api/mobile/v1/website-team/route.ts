import { prisma } from '@/lib/prisma'
import { ok, publicRoute } from '@/lib/mobile-api/http'
import { teamMemberDto } from '@/lib/mobile-api/serializers'

/** GET /api/mobile/v1/website-team — the "Our team" people shown on the website (active only). */
export const GET = publicRoute(async () => {
  const members = await prisma.teamMember.findMany({
    where: { active: true },
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
  })
  return ok(members.map(teamMemberDto))
})

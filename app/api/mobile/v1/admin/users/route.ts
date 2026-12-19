import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { ADMIN, authRoute, ok, pageMeta, query, queryEnum, readPagination } from '@/lib/mobile-api/http'
import { normalizeRole } from '@/lib/mobile-api/auth'
import { ROLE_LABELS } from '@/lib/mobile-api/constants'
import { iso } from '@/lib/mobile-api/serializers'

const FILTER_ROLES = ['candidate', 'recruiter', 'admin', 'super_admin', 'suspended'] as const

/**
 * GET /api/mobile/v1/admin/users?role=recruiter&q=email&page=&pageSize=
 * Accounts with their role ("Team" on the website lists admins, companies and suspended users).
 */
export const GET = authRoute(ADMIN, async ({ req }) => {
  const { page, pageSize, skip, take } = readPagination(req)
  const role = queryEnum(req, 'role', FILTER_ROLES)
  const q = (query(req).get('q') || '').trim().slice(0, 100)

  let idFilter: Prisma.StringFilter | undefined
  if (role === 'candidate') {
    const others = await prisma.roles.findMany({ where: { role: { not: 'candidate' } }, select: { user_id: true } })
    idFilter = { notIn: others.map(r => r.user_id) }
  } else if (role) {
    const rows = await prisma.roles.findMany({ where: { role }, select: { user_id: true } })
    idFilter = { in: rows.map(r => r.user_id) }
  }
  const where: Prisma.UserWhereInput = {
    role: { not: 'deleted' },
    ...(idFilter ? { id: idFilter } : {}),
    ...(q ? { email: { contains: q, mode: 'insensitive' } } : {}),
  }
  const [users, total] = await Promise.all([
    prisma.user.findMany({ where, orderBy: { createdAt: 'desc' }, select: { id: true, email: true, createdAt: true }, skip, take }),
    prisma.user.count({ where }),
  ])
  const roleRows = await prisma.roles.findMany({ where: { user_id: { in: users.map(u => u.id) } } })
  const roleBy = new Map(roleRows.map(r => [r.user_id, r]))
  return ok(
    users.map(u => {
      const r = normalizeRole(roleBy.get(u.id)?.role)
      return {
        id: u.id,
        email: u.email,
        role: r,
        roleLabel: ROLE_LABELS[r],
        allowRecruiterSchedule: roleBy.get(u.id)?.allowRecruiterSchedule ?? false,
        createdAt: iso(u.createdAt),
      }
    }),
    { meta: pageMeta(page, pageSize, total) }
  )
})

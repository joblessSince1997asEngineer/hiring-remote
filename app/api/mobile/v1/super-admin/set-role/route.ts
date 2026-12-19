import { notFound } from '@/lib/mobile-api/errors'
import { authRoute, ok, readJson, SUPER_ADMIN } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { ROLE_LABELS } from '@/lib/mobile-api/constants'
import { findUserByEmail } from '@/lib/mobile-api/accounts'
import { changeUserRole } from '@/lib/mobile-api/services/admin'

const ROLES = ['candidate', 'recruiter', 'admin', 'super_admin', 'suspended'] as const

/**
 * POST /api/mobile/v1/super-admin/set-role   body: { "email": "...", "role": "admin" }
 * The website's "Manage admins" (founder) tool: give any account any role by email.
 */
export const POST = authRoute(SUPER_ADMIN, async ({ req, user }) => {
  const f = new Fields(await readJson(req))
  const email = f.email('email', { required: true, label: 'Email' })
  const role = f.oneOf('role', ROLES, { required: true, label: 'Role' })
  f.assert()
  const target = await findUserByEmail(email!)
  if (!target) throw notFound('User')
  const updated = await changeUserRole(user, target.id, { role: role! })
  return ok({ id: updated.id, email: updated.email, role: updated.role, roleLabel: ROLE_LABELS[updated.role] })
})

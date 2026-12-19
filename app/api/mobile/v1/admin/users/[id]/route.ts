import { ADMIN, authRoute, ok, readJson } from '@/lib/mobile-api/http'
import { Fields } from '@/lib/mobile-api/validate'
import { ROLE_LABELS } from '@/lib/mobile-api/constants'
import { iso } from '@/lib/mobile-api/serializers'
import { changeUserRole } from '@/lib/mobile-api/services/admin'

const SETTABLE = ['candidate', 'recruiter', 'admin', 'super_admin', 'suspended'] as const

/**
 * PATCH /api/mobile/v1/admin/users/{id}
 * body (any of): { "role": "candidate" | "recruiter" | "admin" | "super_admin" | "suspended",
 *                  "allowRecruiterSchedule": true }
 * Website "Team" actions: make admin / make company, suspend / restore, allow scheduling.
 * Suspending takes effect on the user's next request (app and website).
 */
export const PATCH = authRoute<{ id: string }>(ADMIN, async ({ req, params, user }) => {
  const f = new Fields(await readJson(req))
  const role = f.oneOf('role', SETTABLE, { label: 'Role' })
  const allowRecruiterSchedule = f.boolean('allowRecruiterSchedule', { label: 'allowRecruiterSchedule' })
  if (role === null) f.fail('role', 'Role cannot be empty.')
  if (allowRecruiterSchedule === null) f.fail('allowRecruiterSchedule', 'Send true or false.')
  if (role === undefined && allowRecruiterSchedule === undefined) f.fail('body', 'Send role and/or allowRecruiterSchedule.')
  f.assert()

  const updated = await changeUserRole(user, params.id, {
    role: role ?? undefined,
    allowRecruiterSchedule: allowRecruiterSchedule ?? undefined,
  })
  return ok({
    id: updated.id,
    email: updated.email,
    role: updated.role,
    roleLabel: ROLE_LABELS[updated.role],
    allowRecruiterSchedule: updated.allowRecruiterSchedule,
    createdAt: iso(updated.createdAt),
  })
})

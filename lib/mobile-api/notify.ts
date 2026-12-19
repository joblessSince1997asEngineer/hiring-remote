import * as Sentry from '@sentry/nextjs'
import { prisma } from '@/lib/prisma'

/**
 * In-app ("bell") notifications, written exactly like the website writes them
 * (same type, title, message and website link), so users see the same
 * notifications whether they use the website or the app.
 *
 * Best effort: the action that triggered a notification has already been
 * saved, so a notification failure is logged and never turns into an error
 * response (which would make the app retry an action that succeeded).
 */

export type NotificationInput = {
  type: string
  title: string
  message: string
  link?: string | null
}

export async function notifyUsers(userIds: Iterable<string>, n: NotificationInput) {
  try {
    const wanted = [...new Set([...userIds].filter(Boolean))]
    if (wanted.length === 0) return
    // Skip ids without a User row (e.g. an orphaned Roles row) — they would fail the foreign key.
    const existing = await prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true } })
    if (existing.length === 0) return
    await prisma.notification.createMany({
      data: existing.map(({ id }) => ({
        userId: id,
        type: n.type,
        title: n.title,
        message: n.message,
        link: n.link ?? null,
      })),
    })
  } catch (err) {
    console.error('[mobile-api] notification failed (non-fatal):', err)
    try {
      Sentry.captureException(err)
    } catch {
      // ignore
    }
  }
}

/** User ids of everyone with one of the given roles (default: admin + super_admin). */
export async function staffIds(roles: string[] = ['admin', 'super_admin']): Promise<string[]> {
  const rows = await prisma.roles.findMany({
    where: { role: { in: roles } },
    select: { user_id: true },
  })
  return rows.map(r => r.user_id)
}

export async function notifyAdmins(
  n: NotificationInput,
  opts: { roles?: string[]; exceptUserId?: string } = {}
) {
  let ids: string[]
  try {
    ids = await staffIds(opts.roles)
  } catch (err) {
    console.error('[mobile-api] could not load admins to notify (non-fatal):', err)
    return
  }
  await notifyUsers(
    ids.filter(id => id !== opts.exceptUserId),
    n
  )
}

/**
 * The trash (#519): GET /api/admin/deleted lists the deleted entities, newest first, from the objects' metadata
 * (no body is read). Admins only. docs/TRASH.md.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { listTrash } from '~/_lib/trash.ts'

interface Env { SESSION_SECRET: string; PROPOSALS?: R2Bucket }

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard
  if (!env.PROPOSALS) return json({ error: 'PROPOSALS R2 binding missing' }, 502)
  try {
    return json({ ok: true, deleted: await listTrash(env.PROPOSALS) })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}

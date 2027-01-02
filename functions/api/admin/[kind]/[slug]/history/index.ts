/** GET /api/admin/<kind>/:slug/history → { revisions }   the page's published versions, newest first (#520). Editors and admins. */

import type { R2Bucket } from '@cloudflare/workers-types'
import { requireEditor } from '~/_lib/require-editor.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { listRevisions } from '~/_lib/revisions.ts'
import { json, onEntity } from '~/_lib/working-request.ts'
import { isWorkingKind } from '../../../../../../src/utils/workingCopy.ts'

interface Env extends Neo4jEnv { SESSION_SECRET: string; WORKING: R2Bucket }

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireEditor(request, env)
  if (guard instanceof Response) return guard
  const kind = String(params.kind)
  if (!isWorkingKind(kind)) return json({ error: `Unknown kind: ${kind}` }, 404)
  return onEntity(env, kind, String(params.slug), async entity => ({ revisions: await listRevisions(env.WORKING, kind, entity.id) }))
}

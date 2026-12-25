/**
 * Working-copy names and marks on the rows an editor reads (#543). A draft's page holds no name in the graph (#521),
 * and a published page with edits waiting is marked. A row is decorated, never added: every working copy has a page.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { listWorkingCopies } from './working-copies.ts'

/**
 * Decorate `rows` in place. The copies are read from their metadata alone, and their pages found by id, as a copy is
 * keyed by it. A store that cannot be read leaves the rows as the graph has them: a list without marks beats no list.
 */
export async function decorateNames(
  env: Neo4jEnv, bucket: R2Bucket, rows: Record<string, unknown>[], columns: { slug: string; name: string },
): Promise<void> {
  if (!rows.length) return
  try {
    const copies = (await listWorkingCopies(bucket)).filter(c => c.kind === 'person')
    if (!copies.length) return
    const pages = await runCypher<{ id: string; slug: string; state: string }>(env, `
      MATCH (p:Person) WHERE p.id IN $ids
      RETURN p.id AS id, p.slug AS slug, coalesce(p.state, 'published') AS state`, { ids: copies.map(c => c.id) }, 'Read')
    const names = new Map(copies.map(c => [c.id, c.name]))
    const bySlug = new Map(pages.map(p => [p.slug, p]))
    for (const row of rows) {
      const page = bySlug.get(row[columns.slug] as string)
      if (!page) continue
      row[columns.name] = names.get(page.id)
      // A draft has no published version to differ from.
      if (page.state !== 'draft') row.changed = true
    }
  } catch (e) {
    console.error('[working-names] rows left undecorated:', e)
  }
}

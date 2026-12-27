/**
 * Working-copy names and marks on the rows an editor reads (#543). A draft's page holds no name in the graph (#521),
 * and a published page with edits waiting is marked. A list's row is decorated, never added: every working copy has a page.
 * Only a search adds rows, for the pages it can find by the working copy's name alone.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { listWorkingCopies } from './working-copies.ts'
import { KIND_LABELS } from './duplicate.ts'
import { labelExpr } from './entity-images.ts'
import type { WorkingNames } from '../_queries/define.ts'

/**
 * Decorate `rows` in place. The copies are read from their metadata alone, and their pages found by id, as a copy is
 * keyed by it. A store that cannot be read leaves the rows as the graph has them: a list without marks beats no list.
 * A stub has no name in the graph (#542), so a row still without one is given its slug: the pages sort and search by it.
 */
export async function decorateNames(
  env: Neo4jEnv, bucket: R2Bucket, rows: Record<string, unknown>[], columns: WorkingNames, params: Record<string, unknown> = {},
): Promise<void> {
  const { only, within } = columns
  if (within) rows = rows.flatMap(row => row[within] as Record<string, unknown>[])
  await fromCopies(env, bucket, rows, columns, params)
  for (const row of rows) {
    if (!only || only.values.includes(row[only.column] as string)) row[columns.name] ??= row[columns.slug]
  }
}

async function fromCopies(
  env: Neo4jEnv, bucket: R2Bucket, rows: Record<string, unknown>[], columns: WorkingNames, params: Record<string, unknown> = {},
): Promise<void> {
  const { search, only, kind = 'person' } = columns
  // A search can find what the graph did not, so it looks also when the graph found nothing.
  if (!rows.length && !search) return
  try {
    const copies = (await listWorkingCopies(bucket)).filter(c => c.kind === kind)
    if (!copies.length) return
    const pages = await runCypher<{ id: string; slug: string; state: string; birthYear: number | null }>(env, `
      MATCH (p:${labelExpr(...KIND_LABELS[kind])}) WHERE p.id IN $ids
      RETURN p.id AS id, p.slug AS slug, coalesce(p.state, 'published') AS state, p.birthYear AS birthYear`,
      { ids: copies.map(c => c.id) }, 'Read')
    const names = new Map(copies.map(c => [c.id, c.name]))
    const bySlug = new Map(pages.map(p => [(columns.prefix ?? '') + p.slug, p]))

    if (search) {
      const term = String(params[search.param]).toLowerCase()
      const found = new Set(rows.map(r => r[columns.slug]))
      for (const page of pages) {
        if (!found.has(page.slug) && names.get(page.id)!.toLowerCase().includes(term)) rows.push({ [columns.slug]: page.slug })
      }
    }
    for (const row of rows) {
      const page = bySlug.get(row[columns.slug] as string)
      // Two kinds can share a slug: a row of another kind is not this page.
      if (!page || (only && !only.values.includes(row[only.column] as string))) continue
      const year = columns.year ? row[columns.year] ?? page.birthYear : null
      const name = `${names.get(page.id)}${columns.suffix ?? ''}`
      const date = columns.date ? row[columns.date] : null
      row[columns.name] = year ? `${name} (${year as number})` : date ? `${name} · ${date as string}` : name
      // A draft has no published version to differ from.
      if (page.state !== 'draft' && columns.mark !== false) row.changed = true
    }
    const named = (row: Record<string, unknown>) => { const n = row[columns.name]; return typeof n === 'string' ? n : '' }
    if (columns.sort || search) rows.sort((a, b) => named(a).localeCompare(named(b), 'nb'))
    if (search) rows.splice(search.limit)
  } catch (e) {
    console.error('[working-names] rows left undecorated:', e)
  }
}

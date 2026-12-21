/**
 * The activity report (#199), the part that reads: the `:Change` rows of a run of Norwegian days, their counts, and the
 * list of entities behind them with a title and a page to open. The day arithmetic and the counts are in activity.ts.
 * docs/ACTIVITY.md.
 *
 * One range query (`at` is indexed), the filters applied in code so the filter choices can be listed from the same rows,
 * and one lookup of the entities that still exist. A deleted entity has no node, so its title is read from the trash.
 */

import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { listTrash } from './trash.ts'
import { KIND_ROUTES } from '../../src/utils/slugResolver.ts'
import {
  applyFilters, dayRange, eachDay, facets, summarize, yesterday,
  type ChangeRow, type Facets, type Params, type Summary,
} from './activity.ts'

/** The rows the counts are made from. More than this in the range and the counts say so (`truncated`) instead of lying. */
export const MAX_ROWS = 5000
/** The entities listed under the counts, newest first. */
export const LIST_MAX = 500

/** Kinds with a page, as the link audit knows them, plus the units (`/district/`). */
const ROUTES: Record<string, string> = { ...KIND_ROUTES, Unit: '/district/' }

export interface ActivityEnv extends Neo4jEnv { PROPOSALS?: R2Bucket }

export interface EntityRow extends ChangeRow {
  slug:  string
  /** The title now, or for a deleted entity the last one the trash knows; null when neither does. */
  title: string | null
  /** The page, when the entity exists and its kind has one; null for a deleted or renamed one (the id is all there is). */
  path:  string | null
  /** The entity is not in the graph under this slug any more: deleted, in the trash, or renamed. */
  gone:  boolean
}

export interface Activity {
  from:      string
  /** The last day the report can show: yesterday in Oslo. */
  latest:    string
  days:      string[]
  range:     { start: string; end: string }
  summary:   Summary
  facets:    Facets
  entities:  EntityRow[]
  /** More changes in the range than the counts could read. */
  truncated: boolean
  /** More entities than the list shows. */
  listTruncated: boolean
}

const slugOf = (entityId: string) => entityId.slice(entityId.indexOf(':') + 1)

export async function loadActivity(env: ActivityEnv, p: Params): Promise<Activity> {
  const range = dayRange(p.from, p.days)
  const fetched = await runCypher<ChangeRow>(env, `
    MATCH (c:Change) WHERE c.at >= $start AND c.at < $end
    RETURN c.at AS at, c.entityId AS entityId, c.kind AS kind, c.action AS action, c.actor AS actor,
           c.actorName AS actorName, c.via AS via, c.summary AS summary
    ORDER BY c.at DESC
    LIMIT $limit`, { ...range, limit: MAX_ROWS + 1 }, 'Read')
  const truncated = fetched.length > MAX_ROWS
  const all = truncated ? fetched.slice(0, MAX_ROWS) : fetched
  const rows = applyFilters(all, p)

  const days = eachDay(p.from, p.days)
  const listed = rows.slice(0, LIST_MAX)
  return {
    from: p.from, latest: yesterday(), days, range,
    summary:  summarize(rows, days),
    facets:   facets(all),
    entities: await describe(env, listed),
    truncated,
    listTruncated: rows.length > LIST_MAX,
  }
}

/** Titles and pages for the listed changes: from the graph where the entity still is, from the trash where it was deleted. */
async function describe(env: ActivityEnv, rows: readonly ChangeRow[]): Promise<EntityRow[]> {
  const slugs = [...new Set(rows.map(r => slugOf(r.entityId)))]
  const kinds = [...new Set(rows.map(r => r.kind))]
  const live = new Map<string, string | null>()
  if (slugs.length) {
    const found = await runCypher<{ label: string; slug: string; title: string | null }>(env, `
      MATCH (n) WHERE n.slug IN $slugs AND any(l IN labels(n) WHERE l IN $kinds)
      RETURN [l IN labels(n) WHERE l IN $kinds][0] AS label, n.slug AS slug,
             coalesce(n.canonicalName, n.title, n.codeName, n.name) AS title`, { slugs, kinds }, 'Read')
    for (const f of found) live.set(`${f.label}:${f.slug}`, f.title)
  }

  const trashed = new Map<string, string>()
  if (env.PROPOSALS && rows.some(r => !live.has(r.entityId))) {
    for (const t of await listTrash(env.PROPOSALS).catch(() => [])) {
      const key = `${t.label}:${t.slug}`
      if (!trashed.has(key)) trashed.set(key, t.name) // newest first, so the last known title wins
    }
  }

  return rows.map(r => {
    const slug = slugOf(r.entityId)
    const exists = live.has(r.entityId)
    const route = ROUTES[r.kind]
    return {
      ...r, slug,
      title: exists ? live.get(r.entityId) ?? null : trashed.get(r.entityId) ?? null,
      path:  exists && route ? route + encodeURIComponent(slug) : null,
      gone:  !exists,
    }
  })
}

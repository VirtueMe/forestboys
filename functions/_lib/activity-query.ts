/**
 * The activity report (#199), the part that reads: the `:Change` rows of a run of Norwegian days, their counts, and the
 * list of entities behind them with a title and a page to open. The day arithmetic and the counts are in activity.ts.
 * docs/ACTIVITY.md.
 *
 * The range and the filters are one query (`at` is indexed), so a filter really does narrow what is read and gets a busy
 * week under the limits. The choices a filter can be set to are their own query over the whole range, so they never depend on
 * what is filtered. Then one lookup of the entities that still exist; a deleted entity has no node, so its title is read from
 * the trash. Where the browser shows a page is the browser's business: the rows carry a kind and a slug, not an address.
 */

import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { listTrash } from './trash.ts'
import {
  dayRange, eachDay, facetsOf, summarize, yesterday,
  type ChangeRow, type Facets, type Params, type Summary,
} from './activity.ts'

/** The rows the counts are made from. More than this in the range and the counts say so (`truncated`) instead of lying. */
export const MAX_ROWS = 5000
/** The entities listed under the counts, newest first. */
export const LIST_MAX = 500

export interface ActivityEnv extends Neo4jEnv { PROPOSALS?: R2Bucket }

export interface EntityRow extends ChangeRow {
  slug:  string
  /** The title now, or for a deleted entity the last one the trash knows; null when neither does. */
  title: string | null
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
  /** The limits above, so the page can say them. */
  limits:    { maxRows: number; listMax: number }
  /** More changes match than the counts could read. */
  truncated: boolean
  /** More entities than the list shows. */
  listTruncated: boolean
}

const slugOf = (entityId: string) => entityId.slice(entityId.indexOf(':') + 1)

export async function loadActivity(env: ActivityEnv, p: Params): Promise<Activity> {
  const range = dayRange(p.from, p.days)
  const [fetched, choices] = await Promise.all([
    runCypher<ChangeRow>(env, `
      MATCH (c:Change) WHERE c.at >= $start AND c.at < $end
        AND ($kind IS NULL OR c.kind = $kind) AND ($action IS NULL OR c.action = $action)
        AND ($actor IS NULL OR c.actor = $actor) AND ($via IS NULL OR c.via = $via)
      RETURN c.at AS at, c.entityId AS entityId, c.kind AS kind, c.action AS action, c.actor AS actor,
             c.actorName AS actorName, c.via AS via, c.summary AS summary
      ORDER BY c.at DESC
      LIMIT $limit`,
      { ...range, kind: p.kind ?? null, action: p.action ?? null, actor: p.actor ?? null, via: p.via ?? null, limit: MAX_ROWS + 1 }, 'Read'),
    runCypher<Pick<ChangeRow, 'kind' | 'actor' | 'actorName' | 'via'>>(env, `
      MATCH (c:Change) WHERE c.at >= $start AND c.at < $end
      RETURN DISTINCT c.kind AS kind, c.actor AS actor, c.actorName AS actorName, c.via AS via`, range, 'Read'),
  ])
  const truncated = fetched.length > MAX_ROWS
  const rows = truncated ? fetched.slice(0, MAX_ROWS) : fetched

  const days = eachDay(p.from, p.days)
  return {
    from: p.from, latest: yesterday(), days, range,
    summary:  summarize(rows, days),
    facets:   facetsOf(choices),
    entities: await describe(env, rows.slice(0, LIST_MAX)),
    limits:   { maxRows: MAX_ROWS, listMax: LIST_MAX },
    truncated,
    listTruncated: rows.length > LIST_MAX,
  }
}

/** Titles for the listed changes: from the graph where the entity still is, from the trash where it was deleted. */
async function describe(env: ActivityEnv, rows: readonly ChangeRow[]): Promise<EntityRow[]> {
  const slugs = [...new Set(rows.map(r => slugOf(r.entityId)))]
  const kinds = [...new Set(rows.map(r => r.kind))]
  const live = new Map<string, string | null>()
  if (slugs.length) {
    const found = await runCypher<{ label: string; slug: string; title: string | null }>(env, `
      MATCH (n) WHERE n.slug IN $slugs AND any(l IN labels(n) WHERE l IN $kinds)
      RETURN [l IN labels(n) WHERE l IN $kinds][0] AS label, n.slug AS slug,
             coalesce(n.canonicalName, n.title, n.codeName, n.name, n.slug) AS title`, { slugs, kinds }, 'Read')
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
    const exists = live.has(r.entityId)
    return {
      ...r, slug: slugOf(r.entityId),
      title: exists ? live.get(r.entityId) ?? null : trashed.get(r.entityId) ?? null,
      gone:  !exists,
    }
  })
}

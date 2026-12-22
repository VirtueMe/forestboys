/**
 * The one door every entity write goes through (#198). The log is a side effect of the door, not something each endpoint has
 * to remember: whoever creates, changes or deletes an entity here gets a `:Change` node in the same transaction, so the log can
 * never disagree with the data. A failed write rolls the `:Change` back with it, and a write that found nothing leaves none.
 *
 * A `:Change` says *that* something changed, by whom and through which channel; it keeps names, never values (what the entity
 * looked like is the history of #520). docs/SCHEMA.md, «Change».
 *
 * `createEntity`, `updateEntity` and `deleteEntity` are for the plain cases. A write with its own shape (a bundle's ops, a move
 * to the trash) builds its statements itself and adds `changeStatement` to its transaction.
 *
 * `labels` and the claim fields are never user input: callers take them from a fixed list, as `entity-state.ts` does.
 */

import { runCypherTx, type CypherStatement, type Neo4jEnv } from './neo4j.ts'
import { deleteOwnedStatement } from './entity-owned.ts'
import { labelExpr } from './entity-images.ts'
import type { SessionUser } from './session.ts'

/** Who did it: the session user, reduced to what the log keeps. */
export interface Actor { id: string; name?: string }

/** How the write arrived: an editor on a page, or an accepted bundle. */
export type Channel = 'editor' | 'bundle'

export type ChangeAction = 'created' | 'edited' | 'deleted'

export const actorOf = (user: Pick<SessionUser, 'id' | 'name'>): Actor => ({ id: user.id, name: user.name })

export interface ChangeInput {
  action:  ChangeAction
  actor:   Actor
  via:     Channel
  /** What changed, by name: property names, `sections`, `edge:MEMBER_OF`. Never values. */
  summary?: readonly string[]
  /** Set by tests; the clock and a random id otherwise. */
  at?:     string
  id?:     string
}

const LABEL_RE = /^[A-Za-z]+$/
const PROP_RE  = /^[A-Za-z][A-Za-z0-9_]*$/

function checkLabels(labels: readonly string[]): void {
  if (!labels.length || !labels.every(l => LABEL_RE.test(l))) throw new Error(`Not a label: ${labels.join('|')}`)
}

function changeParam(c: ChangeInput, summary: readonly string[]): Record<string, unknown> {
  return {
    id:        c.id ?? crypto.randomUUID(),
    at:        c.at ?? new Date().toISOString(),
    action:    c.action,
    actor:     c.actor.id,
    actorName: c.actor.name ?? null,
    via:       c.via,
    summary:   [...new Set(summary)],
  }
}

/**
 * The `:Change` node. The one place that knows which variables it reads: the matched entity `e` and its `kind` must be in scope,
 * and `summary` is a Cypher expression for the names list. Every use goes through `logChange`, or builds on `changeNode` as `updateEntity` does.
 */
const changeNode = (summary: string) => `CREATE (c:Change {id: $change.id, at: $change.at, entityId: kind + ':' + e.slug, kind: kind, action: $change.action,
                                           actor: $change.actor, actorName: $change.actorName, via: $change.via, summary: ${summary}})`

const KIND_OF = `[l IN labels(e) WHERE l IN $labels][0]`

/** `e` is in scope; ends with `c`. */
const logChange = (kindExpr: string) => `WITH e, ${kindExpr} AS kind
                ${changeNode('$change.summary')}`

/**
 * A statement that logs a change to the entity, for a transaction built by hand. It matches the entity, so it writes nothing
 * for one that is not there (and returns `n = 0`). Put it after the write for `created` and `edited`, before it for `deleted`,
 * which is when the entity still exists.
 */
export function changeStatement(labels: readonly string[], slug: string, change: ChangeInput): CypherStatement {
  checkLabels(labels)
  return {
    statement: `MATCH (e:${labelExpr(...labels)} {slug: $slug})
                ${logChange(KIND_OF)}
                RETURN count(c) AS n`,
    parameters: { slug, labels: [...labels], change: changeParam(change, change.summary ?? []) },
  }
}

const countOf = (rows: Record<string, unknown>[][], i: number): number => Number(rows[i]?.[0]?.n ?? 0)

export interface CreateInput {
  label: string
  slug:  string
  /** The node's properties besides `slug`, `state` among them. Null values are not stored. */
  props: Record<string, unknown>
  actor: Actor
  via:   Channel
  /** Statements to run after the node exists, in the same transaction (its sections, its first edges). */
  extra?: readonly CypherStatement[]
  /** What `extra` writes, by name (`edge:INVOLVED_IN`); the property names are added by the door. */
  summary?: readonly string[]
}

/** Creates the node, with its permanent `id` (#545), and logs it. False when there is one with that slug already: nothing is written then, `extra` included. */
export async function createEntity(env: Neo4jEnv, input: CreateInput): Promise<boolean> {
  checkLabels([input.label])
  const { label, slug } = input
  const summary = [...Object.keys(input.props).filter(k => k !== 'slug'), ...(input.summary ?? [])]
  const statements: CypherStatement[] = [{
    statement: `OPTIONAL MATCH (x:\`${label}\` {slug: $slug})
                WITH x WHERE x IS NULL
                CREATE (e:\`${label}\` {slug: $slug})
                SET e += $props, e.id = randomUUID()
                ${logChange('$label')}
                RETURN count(c) AS n`,
    guard: true,
    parameters: { slug, label, props: input.props, change: changeParam({ action: 'created', actor: input.actor, via: input.via }, summary) },
  }, ...(input.extra ?? [])]
  const out = await runCypherTx(env, statements)
  return countOf(out, 0) > 0
}

export interface UpdateInput {
  /** One label, or the labels a kind can have (an event is an Operation or an Incident). */
  labels: readonly string[]
  slug:   string
  /** Scalar properties to set; null clears one. */
  props?: Record<string, unknown>
  /**
   * Claim fields among `props`: a claim whose value changes is marked `<field>_sourceRef: 'admin-edit'` and
   * `<field>_state: 'verified'` (`unknown` when cleared), so the Sanity sync can tell a graph edit from an older Sanity state.
   */
  claims?: readonly string[]
  actor:  Actor
  via:    Channel
  /**
   * Statements that change the entity's sections or edges, run after it is found, in the same transaction. One that must find
   * something (the other end of an edge) is marked `guard` and returns `count(…) AS n`: when it finds nothing, the whole write
   * is rolled back, the log with it, and the result is `missing`.
   */
  extra?: readonly CypherStatement[]
  /** What `extra` changes, by name: `sections`, `edge:MEMBER_OF`. The names of the properties that differ are added by the door. */
  summary?: readonly string[]
}

/** `missing`: no such entity, or a guard among `extra` found nothing; nothing is written and nothing logged. `unchanged`: nothing differs and nothing is logged. */
export type UpdateResult = 'edited' | 'unchanged' | 'missing'

/**
 * Changes the entity and logs one edit naming what differs. A save that changes nothing writes no `:Change`; `extra` is run
 * all the same, and a caller that has `extra` names what it changes in `summary`, which makes the edit worth logging.
 */
export async function updateEntity(env: Neo4jEnv, input: UpdateInput): Promise<UpdateResult> {
  checkLabels(input.labels)
  const props  = input.props ?? {}
  const keys   = Object.keys(props)
  const claims = (input.claims ?? []).filter(f => f in props)
  for (const k of [...keys, ...claims]) if (!PROP_RE.test(k)) throw new Error(`Not a property name: ${k}`)
  const extra = input.extra ?? []
  if (extra.length && !input.summary?.length) throw new Error('A write with extra statements must name what they change')

  const marks = claims.map(f => `
                FOREACH (_ IN CASE WHEN e.${f} = $props.${f} OR (e.${f} IS NULL AND $props.${f} IS NULL) THEN [] ELSE [1] END |
                  SET e.${f}_sourceRef = 'admin-edit',
                      e.${f}_state = CASE WHEN $props.${f} IS NULL THEN 'unknown' ELSE 'verified' END)`).join('')
  // The names that differ are read before the write; a null on either side counts, two nulls do not.
  const set = keys.length ? `${marks}\n                SET e += $props` : ''

  const out = await runCypherTx(env, [
    {
      statement: `MATCH (e:${labelExpr(...input.labels)} {slug: $slug})
                  WITH e, [k IN keys($props) WHERE (e[k] IS NULL) <> ($props[k] IS NULL) OR e[k] <> $props[k]] + $named AS names${set}
                  WITH e, ${KIND_OF} AS kind, names
                  FOREACH (_ IN CASE WHEN size(names) > 0 THEN [1] ELSE [] END | ${changeNode('names')})
                  RETURN 1 AS n, size(names) AS logged`,
      guard: true,
      parameters: { slug: input.slug, labels: [...input.labels], props, named: [...(input.summary ?? [])], change: changeParam({ action: 'edited', actor: input.actor, via: input.via }, []) },
    },
    ...extra,
  ])
  const row = out[0]?.[0]
  if (!row) return 'missing'
  // An `extra` guard that found nothing rolled the whole transaction back, the `:Change` with it.
  if (extra.some((x, i) => x.guard && !(Number(out[i + 1]?.[0]?.n ?? 0) > 0))) return 'missing'
  return Number(row.logged) > 0 ? 'edited' : 'unchanged'
}

export interface DeleteInput {
  /** The kind's label as `entity-owned.ts` knows it. */
  label: string
  slug:  string
  actor: Actor
  via:   Channel
}

/**
 * Deletes the entity with the texts and names it owns (`deleteOwnedStatement`), and logs it. False when there is no such
 * entity. A delete into the trash (`trash.ts`) has its own steps and logs with `changeStatement`.
 */
export async function deleteEntity(env: Neo4jEnv, input: DeleteInput): Promise<boolean> {
  checkLabels([input.label])
  const { label, slug } = input
  const out = await runCypherTx(env, [
    { ...changeStatement([label], slug, { action: 'deleted', actor: input.actor, via: input.via }), guard: true },
    deleteOwnedStatement(label, slug),
    { statement: `MATCH (e:\`${label}\` {slug: $slug}) DETACH DELETE e`, parameters: { slug } },
  ])
  return countOf(out, 0) > 0
}

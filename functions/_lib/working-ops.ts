/**
 * What a Person's editors save that the proposals' ops could not hold (#539): links kept apart by their own id (a stay, a
 * rank), the sources of a description, a description taken away, and the note on a relation. Only a working copy holds
 * these: ingest refuses them from a bundle (bundle-validate.ts). The statements run in the apply's transaction.
 */

import { runCypher, type CypherStatement, type Neo4jEnv } from './neo4j.ts'
import { stableSha } from './stable-sha.ts'
import type { NoteName, SetNoteOp } from './bundle-validate.ts'
import { RANK_NOTE, STAY_NOTE, repointNoteStatements } from './edge-note.ts'
import { SECTION_SOURCES, sectionRows } from './section-statements.ts'

export interface NoteKind {
  /** Whose note it is; a person's when left out. */
  ownerLabel?: 'Organization'
  noteEdge:    string
  aboutEdge:   string
  targetLabel: string | null   // null: the note is about one edge, found by its id
  idKind:      string
  /** For a note about one edge: the edge, and the property on the Description holding its id. */
  edge?:       string
  keyProp?:    string
}

const onTarget = (noteEdge: string, aboutEdge: string, targetLabel: string, idKind: string): NoteKind => ({ noteEdge, aboutEdge, targetLabel, idKind })
const onEdge = (k: typeof STAY_NOTE, idKind: string): NoteKind =>
  ({ noteEdge: k.noteEdge, aboutEdge: k.aboutEdge, targetLabel: null, idKind, edge: k.edge, keyProp: k.keyProp })

export const NOTE_KINDS = {
  membership: onTarget('HAS_MEMBERSHIP_NOTE', 'ABOUT_UNIT', 'Unit', 'membership'),
  attendance: onTarget('HAS_ATTENDANCE_NOTE', 'ABOUT_UNIT', 'Unit', 'attendance'),
  incident:   onTarget('HAS_INCIDENT_NOTE', 'ABOUT_INCIDENT', 'Incident', 'incident'),
  operation:  onTarget('HAS_OPERATION_NOTE', 'ABOUT_OPERATION', 'Operation', 'operation'),
  stay:       onEdge(STAY_NOTE, 'stay'),
  rank:       onEdge(RANK_NOTE, 'rank'),
  // The organization's own note about one of its units (#627).
  'member-unit': { ...onTarget('HAS_MEMBER_UNIT_NOTE', 'ABOUT_UNIT', 'Unit', 'member-unit'), ownerLabel: 'Organization' },
} satisfies Record<NoteName, NoteKind>

export type NoteSection = SetNoteOp['sections'][number]
export type Sources = Pick<NoteSection, 'citations' | 'sourcedFromId'>

const cites = (s: Sources) => (s.citations ?? []).map(c => `${c.sourceId} ${c.inline}`).sort()

/** The same sources give the same sha, whatever order they were read in. */
export const sourcesSha = (s: Sources): Promise<string> => stableSha([cites(s), s.sourcedFromId ?? null])

/** `''` for no note. */
export async function noteSha(sections: readonly NoteSection[]): Promise<string> {
  if (!sections.length) return ''
  return stableSha([...sections].sort((a, b) => a.order - b.order).map(s => [s.order, s.content, cites(s), s.sourcedFromId ?? null]))
}

const READ_SOURCES = `
    OPTIONAL MATCH (d)-[c:CITES]->(cs:Source)
    WITH d, [x IN collect({inline: c.inline, sourceId: cs.id}) WHERE x.sourceId IS NOT NULL] AS citations
    OPTIONAL MATCH (d)-[:SOURCED_FROM]->(f:Source)
    RETURN d.order AS order, d.content AS content, citations, f.id AS sourcedFromId`

/** The sources of the description of this order on the node `match` binds as `e`. */
export async function readSources(env: Neo4jEnv, match: string, parameters: Record<string, unknown>, order: number): Promise<Sources> {
  const [row] = await runCypher<Sources>(env, `MATCH ${match}-[:HAS_CONTENT]->(d:Description {order: $order})${READ_SOURCES}`, { ...parameters, order })
  return row ?? {}
}

/** Where the note is, as a pattern with its description as `d`, and the key `$target` then stands for. */
function noteAt(name: NoteName, target: string): { match: string; key: string } {
  const k: NoteKind = NOTE_KINDS[name]
  return k.targetLabel
    ? { match: `(:${k.ownerLabel ?? 'Person'} {slug: $slug})-[:${k.noteEdge}]->(d:Description)-[:${k.aboutEdge}]->(:\`${k.targetLabel}\` {slug: $target})`, key: target.slice(target.indexOf(':') + 1) }
    : { match: `(:Person {slug: $slug})-[:${k.noteEdge}]->(d:Description {${k.keyProp}: $target})`, key: target }
}

export async function readNote(env: Neo4jEnv, slug: string, name: NoteName, target: string): Promise<NoteSection[]> {
  const { match, key } = noteAt(name, target)
  const rows = await runCypher<NoteSection>(env, `MATCH ${match}${READ_SOURCES}`, { slug, target: key })
  return rows.map(r => ({ ...r, order: Number(r.order) }))
}

/** The slug of whoever a `set-note` op is the note of: the op's `owner`, else the entity it is on. */
export function noteOwner(op: SetNoteOp, kind: string, slug: string): string {
  if (op.owner) return op.owner.slice(op.owner.indexOf(':') + 1)
  const k: NoteKind = NOTE_KINDS[op.note]
  const owner = k.ownerLabel ?? 'Person'
  if (kind !== owner) throw new Error(`set-note: ${kind}:${slug} is not a ${owner}`)
  return slug
}

/**
 * How a link with an id is told apart, on `r`. A crew link from before the editors gave each one an id, or from a bundle,
 * has none: it goes by its element id until a publish gives it one.
 */
export const edgeKey = (type: string, r = 'r'): string => type === 'CREW_OF' ? `coalesce(${r}.id, elementId(${r}))` : `${r}.id`

/** The end of a relationship pattern: a pairing has no direction, and is stored as whichever end it was made from. */
export const arrowOf = (type: string): '->' | '-' => type === 'PAIRED_WITH' ? '-' : '->'

/** The link with this id, made or moved to these ends. A moved link keeps what it carried. */
export function keyedEdgeStatement(a: string, b: string, type: string, parameters: Record<string, unknown>): CypherStatement {
  return {
    statement: `MATCH ${a}, ${b}
                OPTIONAL MATCH ()-[old:\`${type}\`]->() WHERE ${edgeKey(type, 'old')} = $edgeId
                WITH a, b, old, properties(old) AS kept
                DELETE old
                WITH a, b, kept
                CREATE (a)-[r:\`${type}\`]->(b)
                SET r = coalesce(kept, $stamp)
                SET r += $props, r.id = $id`,
    // An element id is not stable enough to store.
    parameters: { ...parameters, id: String(parameters.edgeId).includes(':') ? crypto.randomUUID() : parameters.edgeId },
  }
}

/** After the links with these ids have changed: their notes follow them, and the note of a link that is gone goes too. */
export function noteUpkeepStatements(type: string, ids: string[], removed: string[]): CypherStatement[] {
  const kind = [STAY_NOTE, RANK_NOTE].find(k => k.edge === type)
  if (!kind) return []
  return [
    ...repointNoteStatements(kind).map(statement => ({ statement, parameters: { ids } })),
    ...(removed.length ? [{
      statement:  `MATCH (:Person)-[:${kind.noteEdge}]->(d:Description) WHERE d.${kind.keyProp} IN $removed DETACH DELETE d`,
      parameters: { removed },
    }] : []),
  ]
}

/** Replaces the note on the person `slug`. */
export function noteStatements(slug: string, op: SetNoteOp): CypherStatement[] {
  const k: NoteKind = NOTE_KINDS[op.note]
  const { match: old, key } = noteAt(op.note, op.target)
  const params = { slug, target: key }
  const wipe = { statement: `MATCH ${old} DETACH DELETE d`, parameters: params }
  if (!op.sections.length) return [wipe]

  const idPrefix = k.targetLabel ? `desc:${k.idKind}:${slug}:${key}` : `desc:${k.idKind}:${key}`
  const at = k.targetLabel
    ? `MATCH (p:${k.ownerLabel ?? 'Person'} {slug: $slug}) MATCH (t:\`${k.targetLabel}\` {slug: $target})`
    : `MATCH (p:Person {slug: $slug})-[:${k.edge} {id: $target}]->(t)`
  return [wipe, {
    statement: `
      ${at}
      UNWIND $sections AS s
      CREATE (p)-[:${k.noteEdge}]->(d:Description { id: s.id, order: s.order, content: s.content${k.keyProp ? `, ${k.keyProp}: $target` : ''} })
      CREATE (d)-[:${k.aboutEdge}]->(t)${SECTION_SOURCES}`,
    parameters: { ...params, sections: sectionRows(idPrefix, op.sections) },
  }]
}

/** Replaces the source links of one description of the entity. `match` binds it as `d`. */
export function sourceStatements(match: string, parameters: Record<string, unknown>, citations: unknown[], sourcedFromId: string | null): CypherStatement[] {
  return [
    { statement: `MATCH ${match}-[x:CITES|SOURCED_FROM]->() DELETE x`, parameters },
    { statement: `MATCH ${match} WITH d, $s AS s${SECTION_SOURCES}`, parameters: { ...parameters, s: { citations, sourcedFromId } } },
  ]
}

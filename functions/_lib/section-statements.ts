/**
 * The statements that write an entity's description sections (`HAS_CONTENT` → `Description`, each with its `SOURCED_FROM` and
 * `CITES` edges), as a list for a transaction: the facade runs them with the write it logs (#198). The body is checked by
 * `parseSections` in `edge-note.ts`.
 */

import type { CypherStatement } from './neo4j.ts'

export interface SectionInput {
  order:          number
  content:        string
  citations?:     { inline: boolean; sourceId: string }[]
  sourcedFromId?: string | null
}

export const sectionRows = (idPrefix: string, sections: readonly SectionInput[]) => sections.map(s => ({
  id:            `${idPrefix}:${s.order}`,
  order:         s.order,
  content:       s.content,
  citations:     s.citations ?? [],
  sourcedFromId: typeof s.sourcedFromId === 'string' ? s.sourcedFromId : null,
}))

/** After `CREATE … (d:Description)` with `d` and `s` in scope: the source edges of one section. */
export const SECTION_SOURCES = `
        WITH d, s
        OPTIONAL MATCH (fromSrc:Source {id: s.sourcedFromId})
        FOREACH (_ IN CASE WHEN s.sourcedFromId IS NOT NULL AND fromSrc IS NOT NULL THEN [1] ELSE [] END |
          CREATE (d)-[:SOURCED_FROM]->(fromSrc)
        )
        WITH d, s
        UNWIND (CASE WHEN size(s.citations) > 0 THEN s.citations ELSE [null] END) AS cite
        OPTIONAL MATCH (citeSrc:Source {id: cite.sourceId})
        FOREACH (_ IN CASE WHEN cite IS NOT NULL AND citeSrc IS NOT NULL THEN [1] ELSE [] END |
          CREATE (d)-[:CITES {inline: cite.inline}]->(citeSrc)
        )`

/** Replaces all the sections of the entity: the old ones go with their edges, the new ones are written. `label` is never user input. */
export function replaceSectionsStatements(label: string, slug: string, idPrefix: string, sections: readonly SectionInput[]): CypherStatement[] {
  const out: CypherStatement[] = [{
    statement:  `MATCH (e:\`${label}\` {slug: $slug})-[:HAS_CONTENT]->(d:Description) DETACH DELETE d`,
    parameters: { slug },
  }]
  if (sections.length) out.push({
    statement: `
        MATCH (e:\`${label}\` {slug: $slug})
        UNWIND $sections AS s
        CREATE (e)-[:HAS_CONTENT]->(d:Description { id: s.id, order: s.order, content: s.content })${SECTION_SOURCES}`,
    parameters: { slug, sections: sectionRows(idPrefix, sections) },
  })
  return out
}

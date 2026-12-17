/**
 * The registry: every named query the server will run, by name. One module per
 * area of the site (`source.ts`, `article.ts`, …); add the module's queries
 * to `AREAS`. Names must be unique across areas.
 */

import type { NamedQuery } from './define.ts'
import { sourceQueries } from './source.ts'
import { articleQueries } from './article.ts'
import { personQueries } from './person.ts'
import { unitQueries } from './unit.ts'
import { organizationQueries } from './organization.ts'
import { eventQueries } from './event.ts'
import { transportQueries } from './transport.ts'
import { equipmentQueries } from './equipment.ts'
import { locationQueries } from './location.ts'
import { stationQueries } from './station.ts'
import { outlineQueries } from './outline.ts'
import { registreQueries } from './registre.ts'
import { sitecacheQueries } from './sitecache.ts'
import { eventlistQueries } from './eventlist.ts'
import { eventdayQueries } from './eventday.ts'
import { pageQueries } from './page.ts'
import { roleQueries } from './role.ts'
import { entitynameQueries } from './entityname.ts'
import { relationQueries } from './relation.ts'
import { pickerQueries } from './picker.ts'
import { slugQueries } from './slug.ts'
import { adminQueries } from './admin.ts'

const AREAS: Record<string, NamedQuery>[] = [
  sourceQueries,
  articleQueries,
  personQueries,
  unitQueries,
  organizationQueries,
  eventQueries,
  transportQueries,
  equipmentQueries,
  locationQueries,
  stationQueries,
  outlineQueries,
  registreQueries,
  sitecacheQueries,
  eventlistQueries,
  eventdayQueries,
  pageQueries,
  roleQueries,
  entitynameQueries,
  relationQueries,
  pickerQueries,
  slugQueries,
  adminQueries,
]

function collect(areas: Record<string, NamedQuery>[]): Map<string, NamedQuery> {
  const all = new Map<string, NamedQuery>()
  for (const area of areas) {
    for (const [name, q] of Object.entries(area)) {
      if (all.has(name)) throw new Error(`Query name «${name}» is defined twice`)
      all.set(name, q)
    }
  }
  return all
}

export const QUERIES: ReadonlyMap<string, NamedQuery> = collect(AREAS)

export function getQuery(name: string): NamedQuery | undefined {
  return QUERIES.get(name)
}

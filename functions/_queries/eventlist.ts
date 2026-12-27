/** The event list of /events (useEventsList): every Incident and Operation with its first photograph. */

import { DISTRICT_NAMES, defineQueries, visible, EVENT_TITLES } from './define.ts'

export const eventlistQueries = defineQueries('eventlist', {
  all: {
    access: 'public',
    params: {},
    workingNames: [DISTRICT_NAMES, EVENT_TITLES],
    cypher: `
      MATCH (e)
      WHERE (e:Incident OR e:Operation) AND ${visible('e')}
      OPTIONAL MATCH (e)-[:ORCHESTRATED_BY]->(org:Organization)
      WHERE ${visible('org')}
      OPTIONAL MATCH (e)-[:IN_DISTRICT]->(dist:Unit)
      WHERE ${visible('dist')}
      OPTIONAL MATCH (e)-[:HAS_IMAGE]->(img:Source)
      WHERE coalesce(img.kind, 'photograph') = 'photograph' AND ${visible('img')}
      WITH e, org, dist, img ORDER BY coalesce(img.id, '')
      WITH e, org, dist, head(collect(img)) AS firstImg
      RETURN e.slug AS slug,
             coalesce(e.codeName, e.canonicalName, e.title) AS title,
             e.date AS date,
             org.canonicalName AS organization,
             dist.canonicalName AS district,
             dist.slug AS districtSlug,
             firstImg.url AS thumbnailUrl,
             coalesce(e.state, 'published') AS state
      ORDER BY e.date ASC, title ASC`,
  },
})

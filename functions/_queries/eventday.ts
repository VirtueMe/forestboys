/** The day panel of /events (DatePanel): the events of one date, and the nearest dates before and after with any. */

import { defineQueries, visible, EVENT_TITLES } from './define.ts'

export const eventdayQueries = defineQueries('eventday', {
  byDate: {
    access: 'public',
    workingNames: EVENT_TITLES,
    params: { date: 'string' },
    cypher: `
      MATCH (e:Incident|Operation)
      WHERE e.date = $date AND e.slug IS NOT NULL AND ${visible('e')}
      RETURN e.slug AS slug,
             coalesce(e.codeName, e.canonicalName, e.title) AS title,
             CASE WHEN 'Operation' IN labels(e) THEN 'operation' ELSE 'incident' END AS kind
      ORDER BY kind, title`,
  },
  prev: {
    access: 'public',
    params: { date: 'string' },
    cypher: `
      MATCH (e:Incident|Operation)
      WHERE e.date < $date AND ${visible('e')}
      RETURN max(e.date) AS d`,
  },
  next: {
    access: 'public',
    params: { date: 'string' },
    cypher: `
      MATCH (e:Incident|Operation)
      WHERE e.date > $date AND ${visible('e')}
      RETURN min(e.date) AS d`,
  },
})

/** Article queries. An Article has no page of its own; the review preview renders it (useArticleData). */

import { defineQueries, sectionsOf, visible } from './define.ts'

export const articleQueries = defineQueries('article', {
  bySlug: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (a:Article {slug: $slug})
      WHERE ${visible('a')}
      RETURN a.slug AS slug, a.title AS title, a.author AS author, a.topic AS topic`,
  },

  sections: sectionsOf('Article', 'slug'),
})

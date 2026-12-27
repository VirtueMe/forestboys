/**
 * Every write to an entity goes through the entity facade, which logs it (#198, docs/SCHEMA.md, «Change»). This scan keeps it
 * so: a server file whose Cypher writes (CREATE, MERGE, SET, DELETE, REMOVE) must use `entity-facade.ts`, or be named below
 * with the reason it may stay outside. A new file that writes without either fails here, and the way out is the facade, not
 * a longer list.
 *
 * It is a file-level check: it cannot tell a second, raw write in a file that also uses the facade. Review covers that.
 */
import { describe, expect, it } from 'vitest'

// Every server file, as text (Vite's glob, typed here because the functions' tsconfig has no Vite types). Paths are relative to functions/.
declare global { interface ImportMeta { glob<T>(pattern: string[], options: { query: string; import: string; eager: true }): Record<string, T> } }
const SOURCES = import.meta.glob<string>(['/functions/**/*.ts', '!/functions/**/*.test.ts', '!/functions/**/node_modules/**'], { query: '?raw', import: 'default', eager: true })

/** Writes that are not a change to an entity: no :Change is wanted for them. */
const OUTSIDE: Record<string, string> = {
  'api/admin/sources/index.ts':           'Sources are keyed by id and are shared records, not entities of the log',
  'api/admin/sources/[id].ts':            'the same',
  'api/admin/pages/[slug]/cards.ts':      'page cards are site content, not an entity',
  'api/admin/pages/[slug]/cards/[cardId]/image.ts': 'the same',
  'api/admin/roles/index.ts':             'roles are a vocabulary (docs/ROLES.md), not an entity',
  'api/admin/roles/[key]/index.ts':       'the same',
  'api/admin/roles/[key]/sections.ts':    'the same',
  'api/admin/ranks/index.ts':             'ranks are a vocabulary; a person\'s rank edge is logged on the person',
  'api/admin/ranks/[slug].ts':            'the same',
  'api/review-item.ts':                   'a reviewer\'s mark on an import match, not content',
  '_lib/site-settings.ts':                'a setting, kept in D1 beside the users',
}

/** Builders of Cypher: they write nothing themselves, and the file that runs them is checked. */
const BUILDERS: Record<string, string> = {
  '_lib/entity-owned.ts':          'the statements that delete what an entity owns; run inside deleteEntity, trash and bundle apply',
  '_lib/entity-images.ts':         'photo statements; images.ts and the lifecycle callers run them with a change',
  '_lib/section-statements.ts':    'the section statements every sections endpoint passes to updateEntity as `extra`',
  '_lib/working-ops.ts':           'statements for a working copy\'s links, notes and sources, run by the bundle apply, which logs',
  '_lib/names.ts':                 'a station\'s name statements, run by the bundle apply, which logs',
  '_lib/event-crew-cypher.ts':     'crew statements, run as `extra` by their callers',
  '_lib/event-crew.ts':           'the crew statements of a publish, which the bundle apply runs and logs',
  '_lib/event-kind.ts':            'promote/demote statements, run by the event endpoints and bundle apply, which log',
  '_lib/slug-alias-cypher.ts':     'alias statements, run by slug-rename and the create paths, which log',
}

// Not Cypher: comments, an HTTP method in quotes (`'DELETE'`), and SQL for D1 (`UPDATE users SET …`).
const stripNotCypher = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '')
  .replace(/['"]DELETE['"]/g, '').replace(/\bUPDATE\s+\w+\s+SET\b/g, '')
const WRITES = /\b(CREATE|MERGE|DELETE|REMOVE)\b|\bSET\s+[A-Za-z_]+(\.|:|\s*\+?=)/

const files = Object.entries(SOURCES).map(([p, text]) => ({ path: p.replace(/^\/functions\//, ''), text: stripNotCypher(text) }))
const writing = files.filter(f => WRITES.test(f.text))

describe('entity writes go through the facade', () => {
  it('every file that writes uses entity-facade.ts, or is named with a reason', () => {
    const loose = writing
      .filter(f => f.path !== '_lib/entity-facade.ts' && !/entity-facade\.ts'/.test(f.text) && !(f.path in OUTSIDE) && !(f.path in BUILDERS))
      .map(f => f.path)
    expect(loose, 'These files write to the graph without the entity facade (functions/_lib/entity-facade.ts)').toEqual([])
  })

  it('names no file that is gone, that no longer writes, or that now uses the facade', () => {
    const stale = [...Object.keys(OUTSIDE), ...Object.keys(BUILDERS)].filter(path => {
      const f = files.find(x => x.path === path)
      return !f || !WRITES.test(f.text) || /entity-facade\.ts'/.test(f.text)
    })
    expect(stale, 'Remove these from the lists').toEqual([])
  })
})

/**
 * Record the pages of e2e/pages.ts from the local graph, for the browser design checks (#139):
 *
 *   npm run dev:worker                      # the local worker, which reads the local graph (.dev.vars)
 *   node scripts/e2e/record-fixtures.ts          # a dry run: what would be recorded
 *   node scripts/e2e/record-fixtures.ts --write  # writes e2e/fixtures/<kind>-<slug>.json
 *   node scripts/e2e/record-fixtures.ts --only <slug> [--write]   # one page, when the others should stay as they are
 *
 * It opens each page in a browser, as a visitor who is not logged in, and keeps every
 * `POST /api/neo4j/query` with its answer. A page that has an edit mode
 * is then opened again as an admin (`/auth/me` answered with role `admin`, no login) with «Rediger» chosen, and
 * what the edit mode asks for is kept in the same recording (#140). The registry-wide queries
 * the app runs on start-up (no parameters, thousands of rows) are kept to their first rows, and say so
 * (`truncatedFrom`), in a fixed order and with the rows that mention the page's own slug kept as well; a
 * query with parameters is kept whole. Run it again when a page's
 * queries change: the replay then finds nothing for the new query and the test says which.
 * It only ever talks to a local worker.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHmac } from 'node:crypto'
import { dirname, join } from 'node:path'
import { chromium, type Response } from '@playwright/test'
import { fixturePath, PAGES, type PageTarget } from '../../e2e/pages.ts'
import { capNamedRows, capRows, namedRequestKey, requestKey, STAND_IN_ADMIN, type PageRecording, type RecordedQuery } from './replay-key.ts'

const ROOT = join(import.meta.dirname, '..', '..')
const BASE = process.env.RECORD_BASE ?? 'http://localhost:8788'
const WRITE = process.argv.includes('--write')
const onlyAt = process.argv.indexOf('--only')
const ONLY = onlyAt === -1 ? null : process.argv[onlyAt + 1]

const host = new URL(BASE).hostname
if (host !== 'localhost' && host !== '127.0.0.1') {
  console.error(`Refusing to record from ${BASE}: only a local worker (RECORD_BASE must be localhost).`)
  process.exit(2)
}

type Browser = Awaited<ReturnType<typeof chromium.launch>>

/**
 * The edit mode of a page asks for editor-only named queries (the pickers of the relation editors), and the server
 * answers those for a signed-in editor only. `/auth/me` is answered in the browser, so the server still sees nobody:
 * the admin pass sends a short admin token, signed with the local worker's own SESSION_SECRET (.dev.vars), with them.
 */
function adminToken(): string {
  const file = join(ROOT, '.dev.vars')
  const secret = existsSync(file) ? /^SESSION_SECRET=(.+)$/m.exec(readFileSync(file, 'utf8'))?.[1].trim() : undefined
  if (!secret) throw new Error('SESSION_SECRET is not in .dev.vars: the edit mode needs a token the local worker accepts.')
  // An HS256 token in the shape functions/_lib/jwt.ts signs and the worker accepts as `Authorization: Bearer`.
  const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url')
  const iat = Math.floor(Date.now() / 1000)
  const claims = { sub: STAND_IN_ADMIN.id, email: STAND_IN_ADMIN.email, name: STAND_IN_ADMIN.name, role: 'admin', iat, exp: iat + 600 }
  const input = `${b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64url(JSON.stringify(claims))}`
  return `${input}.${b64url(createHmac('sha256', secret).update(input).digest())}`
}

async function record(target: PageTarget, browser: Browser): Promise<PageRecording> {
  const { path, slug } = target
  const queries = new Map<string, RecordedQuery>()
  const pending: Promise<void>[] = []

  /** Open the page once, as a visitor or as an admin in edit mode, and keep what it asks for. */
  async function visit(asAdmin: boolean) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })

    page.on('response', (r: Response) => {
      const req = r.request()
      const url = new URL(r.url())
      if (url.origin !== BASE) return
      if (req.method() === 'POST' && url.pathname === '/api/neo4j/query') {
        pending.push((async () => {
          const body = req.postDataJSON() as { query: string; params?: Record<string, unknown> }
          const json = (await r.json()) as { rows?: unknown[] }
          if (r.ok() && json.rows) queries.set(requestKey(body.query, body.params), capRows(body.query, body.params ?? {}, json.rows, slug))
        })())
      }
      if (req.method() === 'POST' && url.pathname === '/api/neo4j/read') {
        pending.push((async () => {
          const body = req.postDataJSON() as { name: string; params?: Record<string, unknown> }
          const json = (await r.json()) as { rows?: unknown[] }
          const key = namedRequestKey(body.name, body.params)
          // What the visitor was answered stays: the admin pass sees drafts too, and a list a visitor reads is a visitor's.
          if (r.ok() && json.rows && !(asAdmin && queries.has(key))) queries.set(key, capNamedRows(body.name, body.params ?? {}, json.rows, slug))
        })())
      }
    })

    if (asAdmin) {
      await page.route('**/auth/me', route => route.fulfill({ json: STAND_IN_ADMIN }))
      const token = adminToken()
      await page.route('**/api/neo4j/read', route => route.continue({ headers: { ...route.request().headers(), authorization: `Bearer ${token}` } }))
    }
    await page.goto(BASE + path)
    await page.waitForLoadState('networkidle')
    if (asAdmin) {
      await page.getByRole('button', { name: 'Rediger', exact: true }).click()
      await page.waitForLoadState('networkidle')
    }
    // Sections below the fold may load when they come into view.
    for (let y = 0; y < 6; y++) { await page.mouse.wheel(0, 1200); await page.waitForTimeout(250) }
    await page.waitForLoadState('networkidle')
    await Promise.all(pending)
    await page.close()
  }

  await visit(false)
  if (target.edit !== false) await visit(true)

  // In the order of their keys, not of their arrival: responses come back in whatever order the timing gives,
  // and a recording that is written in a different order every time shows a change where there is none.
  const byKey = <T,>(m: Map<string, T>) => [...m.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v)
  return { path, queries: byKey(queries) }
}

const browser = await chromium.launch()
try {
  const targets = ONLY ? PAGES.filter(t => t.slug === ONLY) : PAGES
  if (targets.length === 0) throw new Error(`--only ${ONLY}: no page in e2e/pages.ts has that slug.`)
  for (const target of targets) {
    const recording = await record(target, browser)
    const text = JSON.stringify(recording, null, 1) + '\n'
    console.log(`${target.path.padEnd(28)} ${String(recording.queries.length).padStart(3)} queries, ${(text.length / 1024).toFixed(0)} KB`)
    if (recording.queries.length === 0) throw new Error(`${target.path}: no queries were seen. Is the worker running on ${BASE}?`)
    if (WRITE) {
      const file = join(ROOT, fixturePath(target))
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, text)
    }
  }
} finally {
  await browser.close()
}
console.log(WRITE ? 'Written.' : 'Dry run: nothing written. Pass --write.')

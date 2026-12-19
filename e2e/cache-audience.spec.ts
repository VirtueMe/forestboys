import { expect, test, type Page } from '@playwright/test'
import { replayPage } from './helpers/replay.ts'
import { PAGES } from './pages.ts'

// The lists cached on the device are kept per audience (#381, #374): an editor's hold drafts and a visitor's do not, so a
// draft an editor saw is never served to a visitor, and an unpublished entity leaves a visitor's list at the next
// refresh. What the server leaves out for a visitor is proven against a real Neo4j (functions/_queries/*.neo4j.test.ts);
// here the server is a stub whose list of people we change, and the test looks in IndexedDB.
const person = PAGES.find(p => p.kind === 'person')!
const EDITOR = 'v21-audience:editor'
const VISITOR = 'v21-audience:visitor'

const row = (slug: string) => ({ _id: slug, slug, name: slug, secretName: null, home: null, birthYear: null, events: [] })

async function open(page: Page, as: 'admin' | 'visitor', people: { rows: string[] }) {
  await replayPage(page, person, { as })
  await page.route('**/api/neo4j/read', route => {
    const { name } = route.request().postDataJSON() as { name: string }
    if (name === 'sitecache.people') return route.fulfill({ json: { rows: people.rows.map(row) } })
    return route.fallback()
  })
  await page.goto('/stations')                                  // a page that starts the cache: the home page does not
}

/** What the device holds: each cache key and how many people are in it. Null while the database does not exist yet. */
const stored = (page: Page) => page.evaluate(() => new Promise<Record<string, number> | null>(resolve => {
  const req = indexedDB.open('milorg-v7')
  req.onerror = () => resolve(null)
  req.onsuccess = () => {
    const db = req.result
    if (!db.objectStoreNames.contains('cache')) { db.close(); return resolve(null) }
    const all = db.transaction('cache').objectStore('cache').openCursor()
    const out: Record<string, number> = {}
    all.onsuccess = () => {
      const c = all.result
      if (c) { out[c.key as string] = (c.value as { people: unknown[] }).people.length; c.continue() } else { db.close(); resolve(out) }
    }
  }
}))

const put = (page: Page, key: string, people: number, ageMs = 0) => page.evaluate(({ key, people, ageMs }) => new Promise<void>(resolve => {
  const req = indexedDB.open('milorg-v7')
  req.onsuccess = () => {
    const db = req.result
    const tx = db.transaction('cache', 'readwrite')
    tx.objectStore('cache').put({
      version: 1, indexedAt: new Date(Date.now() - ageMs).toISOString(), locations: [], stations: [], events: [], transport: [], outlines: [],
      people: Array.from({ length: people }, (_, i) => ({ _id: `p${i}`, slug: `p${i}`, name: `p${i}` })), orgColors: {}, districtColors: {},
    }, key)
    tx.oncomplete = () => { db.close(); resolve() }
  }
}), { key, people, ageMs })

test.describe('the cached lists are kept per audience', () => {
  test('an editor\'s list is stored apart, and signing out removes it from the device', async ({ page }) => {
    await open(page, 'admin', { rows: ['a', 'b'] })
    await expect.poll(() => stored(page)).toEqual({ [EDITOR]: 2 })

    await page.locator('.access-initials').click()
    await page.getByRole('menuitem', { name: 'Logg ut' }).click()
    await expect.poll(async () => Object.keys(await stored(page) ?? {})).not.toContain(EDITOR)   // the editor's list is gone from the device
  })

  test('a visitor never reads an editor\'s list left on the device, and it is deleted', async ({ page }) => {
    await open(page, 'visitor', { rows: ['a'] })
    await expect.poll(() => stored(page)).toEqual({ [VISITOR]: 1 })
    await put(page, EDITOR, 5)                                  // what an editor's session left behind
    await page.reload()
    await expect.poll(() => stored(page)).toEqual({ [VISITOR]: 1 })
  })

  test('an entity unpublished since the last visit leaves a visitor\'s list at the next refresh', async ({ page }) => {
    const people = { rows: ['a', 'b'] }
    await open(page, 'visitor', people)
    await expect.poll(() => stored(page)).toEqual({ [VISITOR]: 2 })

    await page.waitForLoadState('networkidle')                  // the app's own write has finished, so it cannot overwrite the aged list below
    people.rows = ['a']                                         // b was unpublished
    await put(page, VISITOR, 2, 10 * 60 * 1000)                 // the stored list is older than a visitor's five minutes
    await page.reload()
    await expect.poll(() => stored(page)).toEqual({ [VISITOR]: 1 })
  })
})

import { expect, test } from '@playwright/test'
import { replayPage } from './helpers/replay.ts'
import { PAGES } from './pages.ts'

// An entity made in the editor starts as a draft (#513): after «Opprett» the page lands on the new address, marked
// «Utkast» with the Publiser button, and Publiser publishes it. That the server writes `state: 'draft'` is proven per kind
// against a real Neo4j (functions/api/admin/create-draft.neo4j.test.ts); here the server is a stub that remembers the
// state, and the new address is a recorded page's, so the page it lands on has content.
const person = PAGES.find(p => p.kind === 'person')!

test('a person made in the editor lands on its page as a draft, and Publiser publishes it', async ({ page }) => {
  const created: unknown[] = []
  const published: unknown[] = []
  let state: 'draft' | 'published' = 'published'          // what the stub answers until the create has run
  await replayPage(page, person, { as: 'admin' })
  await page.route('**/api/neo4j/read', route => {
    const { name } = route.request().postDataJSON() as { name: string }
    if (name === 'admin.entityState') return route.fulfill({ json: { rows: [{ state }] } })
    return route.fallback()
  })
  await page.route('**/api/admin/person/new', route => {
    created.push(route.request().postDataJSON())
    state = 'draft'                                       // what the endpoint does, proven in the neo4j test
    return route.fulfill({ json: { ok: true, slug: person.slug } })
  })
  await page.route(`**/api/admin/person/${person.slug}/state`, route => {
    const body = route.request().postDataJSON() as { state: typeof state }
    published.push(body)
    state = body.state
    return route.fulfill({ json: { ok: true, state } })
  })

  await page.goto('/person/new')
  await page.locator('#edit-canonicalName').fill(person.title)
  await page.getByRole('button', { name: 'Opprett', exact: true }).click()

  await expect(page).toHaveURL(new RegExp(`/person/${person.slug}$`))
  await expect(page.getByTestId('state-badge')).toHaveText('Utkast')
  expect(created).toHaveLength(1)

  await page.getByTestId('publish-btn').click()
  await expect(page.getByTestId('state-badge')).toHaveText('Publisert')
  expect(published).toEqual([{ state: 'published' }])
})

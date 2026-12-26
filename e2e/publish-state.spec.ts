import { expect, test, type Page } from '@playwright/test'
import { openRecordedPage } from './helpers/replay.ts'
import { PAGES } from './pages.ts'

// Publish and unpublish (#373): an admin's edit header shows the state and the button; unpublishing asks first and says
// how many published pages link here; the server is sent the new state. A visitor gets neither the badge nor the button.
// What the server hides from a visitor is proven against a real Neo4j (functions/_queries/*.neo4j.test.ts); here the
// server is a stub that remembers the state.
const person = PAGES.find(p => p.kind === 'person')!

async function open(page: Page, as: 'admin' | 'visitor', state: 'draft' | 'published', linked = 0) {
  const sent: unknown[] = []
  await openRecordedPage(page, person, { as })
  let current = state
  await page.route('**/api/neo4j/read', route => {
    const { name } = route.request().postDataJSON() as { name: string }
    if (name === 'admin.entityState')      return route.fulfill({ json: { rows: [{ state: current }] } })
    if (name === 'admin.entityLinkedFrom') return route.fulfill({ json: { rows: [{ linked }] } })
    return route.fallback()
  })
  await page.route(`**/api/admin/person/${person.slug}/state`, route => {
    const body = route.request().postDataJSON() as { state: typeof state }
    sent.push(body)
    current = body.state
    return route.fulfill({ json: { ok: true, state: body.state } })
  })
  if (as === 'admin') await page.reload()
  return sent
}

test.describe('publish and unpublish, in the edit header', () => {
  test('a draft is marked, and Publiser publishes it', async ({ page }) => {
    const sent = await open(page, 'admin', 'draft')
    await expect(page.getByTestId('state-badge')).toHaveText('Utkast')
    // Under the title, not among the buttons of the edit header (#522).
    await expect(page.getByTestId('publish-control').getByTestId('state-badge')).toHaveCount(0)
    await page.getByTestId('publish-btn').click()
    await expect(page.getByTestId('state-badge')).toHaveText('Publisert')
    expect(sent).toEqual([{ state: 'published' }])
  })

  test('Avpubliser asks first, says how many pages link here, and then unpublishes', async ({ page }) => {
    const sent = await open(page, 'admin', 'published', 3)
    await expect(page.getByTestId('state-badge')).toHaveText('Publisert')
    await page.getByTestId('publish-btn').click()
    await expect(page.getByTestId('unpublish-confirm')).toContainText('3 publiserte sider lenker')
    expect(sent).toEqual([])                                        // nothing is sent before the answer
    await page.getByTestId('unpublish-confirm-btn').click()
    await expect(page.getByTestId('state-badge')).toHaveText('Utkast')
    expect(sent).toEqual([{ state: 'draft' }])
  })

  test('a visitor sees neither the badge nor the button', async ({ page }) => {
    await open(page, 'visitor', 'draft')
    await expect(page.getByTestId('publish-control')).toHaveCount(0)
    await expect(page.getByTestId('state-badge')).toHaveCount(0)
  })
})

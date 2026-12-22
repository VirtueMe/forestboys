import { expect, test, type Page } from '@playwright/test'
import { replayPage } from './helpers/replay.ts'
import { PAGES } from './pages.ts'

/**
 * The page of one source (#179), reached from the «Om kilden» beside it on a page that cites it. The citing page is a
 * recorded one; the source's own queries are answered here.
 */
const PERSON = PAGES.find(p => p.kind === 'person')!

/** Answer `source.*` as a graph that has this source (or, with null, has none). Call after `replayPage`, so it wins. */
async function answerSource(page: Page, type: string | null) {
  await page.route('**/api/neo4j/read', route => {
    const { name, params } = route.request().postDataJSON() as { name: string; params: { id?: string } }
    if (name === 'source.byId') {
      const row = { id: params.id, title: ' En kilde', type, url: 'https://example.test/kilde', authorFreeText: null, publishedDate: null }
      return route.fulfill({ json: { rows: type === null ? [] : [row] } })
    }
    if (name === 'source.sections') return route.fulfill({ json: { rows: [] } })
    if (name === 'source.referrers') return route.fulfill({ json: { rows: [{ kind: 'Person', key: PERSON.slug, name: PERSON.title }] } })
    return route.fallback()
  })
}

test.describe('the page of a source', () => {
  test('is reached from «Om kilden», shows the source and leads back to what cites it', async ({ page }) => {
    const replay = await replayPage(page, PERSON)
    await answerSource(page, 'archive')
    await page.goto(PERSON.path)

    await page.getByRole('link', { name: /^Om kilden:/ }).first().click()

    await expect(page).toHaveURL(/\/source\//)
    await expect(page.getByRole('heading', { level: 1, name: 'En kilde' })).toBeVisible()
    await expect(page.getByText('Kilde · Arkiv')).toBeVisible()
    await page.getByRole('link', { name: PERSON.title }).click()
    await expect(page).toHaveURL(new RegExp(`${PERSON.path}$`))
    expect(replay.warnings()).toEqual([])
  })

  test('says «ikke funnet» for an id the graph does not have', async ({ page }) => {
    await replayPage(page, PERSON)
    await answerSource(page, null)
    await page.goto('/source/finnes-ikke-zz')
    await expect(page.getByTestId('not-found')).toContainText('Kilde ikke funnet.')
  })

  test('is linked from its row in the admin list, unless it is a photograph', async ({ page }) => {
    await replayPage(page, PERSON, { as: 'admin' })
    const row = { url: null, authorFreeText: null, license: null, attribution: null, usage: 1 }
    await page.route('**/api/admin/sources?**', route => route.fulfill({ json: { total: 2, rows: [
      { ...row, id: 'kilde-zz', title: 'En kilde', type: 'archive' },
      { ...row, id: 'img-zz', title: 'Et fotografi', type: 'photograph' },
    ] } }))
    await page.goto('/admin/sources')

    await expect(page.getByRole('link', { name: 'En kilde' })).toHaveAttribute('href', '/source/kilde-zz')
    await expect(page.getByText('Et fotografi')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Et fotografi' })).toHaveCount(0)
  })

  test('is not there for a photograph', async ({ page }) => {
    await replayPage(page, PERSON)
    await answerSource(page, 'photograph')
    await page.goto('/source/img-zz')
    await expect(page.getByTestId('not-found')).toBeVisible()
  })
})

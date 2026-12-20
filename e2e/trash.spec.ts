import { expect, test, type Page } from '@playwright/test'
import { openRecordedPage } from './helpers/replay.ts'
import { PAGES } from './pages.ts'

// Delete into the trash (#519): the edit header's Slett asks first and says what goes with the page; a published page or an
// open bundle blocks it; the trash page lists, restores and deletes for good. What a delete and a restore do to the graph is
// proven against a real Neo4j (functions/_lib/trash.neo4j.test.ts); here the server is a stub.
const person = PAGES.find(p => p.kind === 'person')!

const plan = (blockers: string[] = []) => ({
  ok: true,
  plan: { kind: 'person', label: 'Person', slug: person.slug, name: 'Berit Test', state: blockers.includes('published') ? 'published' : 'draft',
    descriptions: 2, images: 1, crew: 0, relations: { MEMBER_OF: 1, PARTICIPATED_IN: 2 }, blockers },
})

async function openPerson(page: Page, blockers: string[] = []) {
  const sent: string[] = []
  await openRecordedPage(page, person, { as: 'admin' })
  await page.route(`**/api/admin/person/${person.slug}/delete`, route => {
    const method = route.request().method()
    if (method === 'POST') { sent.push('POST'); return route.fulfill({ json: { ok: true, trash: {} } }) }
    return route.fulfill({ json: plan(blockers) })
  })
  await page.reload()
  return sent
}

test.describe('Slett, in the edit header', () => {
  test('asks first, says what goes with the page, and then deletes', async ({ page }) => {
    const sent = await openPerson(page)
    await page.getByTestId('delete-btn').click()
    await expect(page.getByRole('dialog', { name: 'Slett personen' })).toBeVisible()
    await expect(page.getByTestId('delete-confirm')).toContainText('2 tekster, 3 relasjoner og 1 bilde')
    expect(sent).toEqual([])                                           // nothing is sent before the answer
    await page.getByTestId('delete-confirm-btn').click()
    await expect(page).toHaveURL(/\/registre$/)
    expect(sent).toEqual(['POST'])
  })

  test('a published page cannot be deleted: it has to be unpublished first', async ({ page }) => {
    const sent = await openPerson(page, ['published'])
    await page.getByTestId('delete-btn').click()
    await expect(page.getByTestId('delete-blocker')).toContainText('Personen er publisert. Avpubliser først')
    await expect(page.getByTestId('delete-confirm-btn')).toBeDisabled()
    expect(sent).toEqual([])
  })

  test('an open bundle blocks it', async ({ page }) => {
    await openPerson(page, ['bundle'])
    await page.getByTestId('delete-btn').click()
    await expect(page.getByTestId('delete-blocker')).toContainText('åpent forslag berører personen')
    await expect(page.getByTestId('delete-confirm-btn')).toBeDisabled()
  })
})

async function openTrash(page: Page, rows: unknown[]) {
  const calls: string[] = []
  await page.route('**/api/**', route => route.fulfill({ status: 404, json: { error: 'not stubbed' } }))
  await page.route('**/auth/me', route => route.fulfill({ json: { id: 'u', email: 'a@example.org', name: 'Admin', role: 'admin' } }))
  await page.route('**/api/site-settings/site', route => route.fulfill({ json: { name: 'Milorg 2 Utforsker', shortName: 'Milorg 2' } }))
  await page.route('**/api/admin/users**', route => route.fulfill({ json: { users: [] } }))
  await page.route('**/api/admin/deleted', route => route.fulfill({ json: { ok: true, deleted: rows } }))
  await page.route('**/api/admin/deleted/person/**', route => {
    const url = new URL(route.request().url())
    calls.push(`${route.request().method()} ${url.pathname.replace('/api/admin/deleted/person/', '')}${url.search}`)
    return route.fulfill({ json: { ok: true, skipped: [], ...(url.search === '?images=1' ? { images: { deleted: 2, kept: 1, files: 6 } } : {}) } })
  })
  await page.goto('/admin/deleted')
  return calls
}

const row = (slug: string, name: string, images = 1) => ({
  kind: 'person', label: 'Person', slug, at: '20261220T181500Z', name, deletedAt: '2026-12-20T18:15:00Z', deletedBy: 'Jan',
  descriptions: 2, relations: 3, images, crew: 0,
})

test.describe('the trash page', () => {
  test('lists what is deleted, and says when the trash is empty', async ({ page }) => {
    await openTrash(page, [row('berit', 'Berit Test'), row('anna', 'Anna Test')])
    await expect(page.getByTestId('deleted-row')).toHaveCount(2)
    await expect(page.getByTestId('deleted-row').first()).toContainText('slettet')
    await page.unroute('**/api/admin/deleted')
    await page.route('**/api/admin/deleted', route => route.fulfill({ json: { ok: true, deleted: [] } }))
    await page.reload()
    await expect(page.getByTestId('deleted-empty')).toBeVisible()
  })

  test('Gjenopprett restores and the row leaves the list', async ({ page }) => {
    const calls = await openTrash(page, [row('berit', 'Berit Test'), row('anna', 'Anna Test')])
    await page.getByTestId('deleted-row').first().getByTestId('restore-btn').click()
    await expect(page.getByTestId('deleted-row')).toHaveCount(1)
    expect(calls).toEqual(['POST berit/20261220T181500Z/restore'])
  })

  test('Slett for godt asks first, and nothing is sent before the answer', async ({ page }) => {
    const calls = await openTrash(page, [row('berit', 'Berit Test')])
    await page.getByTestId('purge-btn').click()
    await expect(page.getByTestId('purge-confirm')).toContainText('kan ikke hentes tilbake')
    expect(calls).toEqual([])
    await page.getByTestId('purge-confirm-btn').click()
    await expect(page.getByTestId('deleted-empty')).toBeVisible()
    expect(calls).toEqual(['DELETE berit/20261220T181500Z'])
  })

  // The photos stay unless the tick box is on (#524); a page with no photos has no tick box.
  test('Slett for godt has a tick box for the photos, off by default', async ({ page }) => {
    const calls = await openTrash(page, [row('berit', 'Berit Test')])
    await page.getByTestId('purge-btn').click()
    await expect(page.getByTestId('purge-images')).not.toBeChecked()
    await expect(page.getByTestId('purge-confirm')).toContainText('Bildefilene blir liggende')
    await page.getByTestId('purge-images').check()
    await expect(page.getByTestId('purge-confirm')).toContainText('slettes med filene')
    await page.getByTestId('purge-confirm-btn').click()
    await expect(page.getByTestId('purge-notice')).toHaveText('2 bilder slettet, 1 bilde beholdt fordi de brukes andre steder.')
    expect(calls).toEqual(['DELETE berit/20261220T181500Z?images=1'])
  })

  test('the tick box is off again the next time, and an entity with no photos has none', async ({ page }) => {
    const calls = await openTrash(page, [row('berit', 'Berit Test'), row('anna', 'Anna Test', 0)])
    await page.getByTestId('deleted-row').first().getByTestId('purge-btn').click()
    await page.getByTestId('purge-images').check()
    await page.getByRole('button', { name: 'Avbryt' }).click()
    await page.getByTestId('deleted-row').first().getByTestId('purge-btn').click()
    await expect(page.getByTestId('purge-images')).not.toBeChecked()
    await page.getByRole('button', { name: 'Avbryt' }).click()
    await page.getByTestId('deleted-row').last().getByTestId('purge-btn').click()
    await expect(page.getByTestId('purge-images')).toHaveCount(0)
    expect(calls).toEqual([])
  })
})

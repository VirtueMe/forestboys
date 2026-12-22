import { expect, test, type Page } from '@playwright/test'
import { openRecordedPage } from './helpers/replay.ts'
import { PAGES } from './pages.ts'

// Duplicate (#375): an admin's edit header has a Dupliser button; it asks the server for a copy and opens the copy's page
// in edit mode. What the copy holds (scalars and sections, no relations) is proven against a real Neo4j
// (functions/_lib/duplicate.neo4j.test.ts); here the server is a stub. A visitor gets no button.
const person = PAGES.find(p => p.kind === 'person')!

async function open(page: Page, as: 'admin' | 'visitor', answer: { status: number; json: unknown } = { status: 200, json: { ok: true, slug: 'kopi-av-noen', sections: 1 } }) {
  const sent: string[] = []
  await openRecordedPage(page, person, { as })
  await page.route(`**/api/admin/person/${person.slug}/duplicate`, route => {
    sent.push(route.request().method())
    return route.fulfill(answer)
  })
  if (as === 'admin') await page.reload()
  return sent
}

test.describe('duplicate, in the edit header', () => {
  test('Dupliser asks for a copy and goes to its page', async ({ page }) => {
    const sent = await open(page, 'admin')
    await page.getByTestId('duplicate-btn').click()
    await expect(page).toHaveURL(/\/person\/kopi-av-noen$/)
    expect(sent).toEqual(['POST'])
  })

  // The recorded page is the only one the replay knows, so the stub answers with its own slug: the copy "is" this page.
  test('and the page opens in edit mode', async ({ page }) => {
    await open(page, 'admin', { status: 200, json: { ok: true, slug: person.slug, sections: 1 } })
    await expect(page.getByRole('button', { name: 'Rediger', exact: true })).not.toHaveClass(/active/)
    await page.getByTestId('duplicate-btn').click()
    await expect(page.getByRole('button', { name: 'Rediger', exact: true })).toHaveClass(/active/)
  })

  test('a refused copy says so and stays on the page', async ({ page }) => {
    await open(page, 'admin', { status: 409, json: { error: 'Slug finnes allerede' } })
    await page.getByTestId('duplicate-btn').click()
    await expect(page.getByTestId('duplicate-error')).toHaveText('Kunne ikke duplisere. Prøv igjen.')
    await expect(page).toHaveURL(new RegExp(`/person/${person.slug}$`))
  })

  test('a visitor gets no button', async ({ page }) => {
    await open(page, 'visitor')
    await expect(page.getByTestId('duplicate-btn')).toHaveCount(0)
  })
})

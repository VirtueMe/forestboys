import { expect, test, type Page } from '@playwright/test'
import { openRecordedEditMode } from './helpers/replay.ts'
import { PAGES, type PageTarget } from './pages.ts'

/**
 * A page's address is changed from its editor (#287). The recorded pages answer what the page asks; the slug check and
 * the two rename endpoints are answered here.
 */
const KINDS = ['person', 'station', 'location', 'organization', 'unit', 'equipment', 'transport']
const PERSON = PAGES.find(p => p.kind === 'person')!
const NEW_SLUG = 'ny-adresse'

const field = (page: Page, t: PageTarget) => page.locator(`#edit-${t.kind}-slug`)

/** Open the editor with every slug free, and note what is posted to the rename endpoints. */
async function open(page: Page, t: PageTarget): Promise<string[]> {
  await openRecordedEditMode(page, t)
  const posted: string[] = []
  await page.route('**/api/neo4j/read', route => (route.request().postDataJSON() as { name: string }).name === `slug.${t.kind}`
    ? route.fulfill({ json: { rows: [] } }) : route.fallback())
  await page.route(/\/api\/admin\/[^/]+\/[^/]+\/rename(-preview)?$/, route => {
    const path = new URL(route.request().url()).pathname
    posted.push(path)
    return route.fulfill({ json: path.endsWith('preview')
      ? { ok: true, from: t.slug, to: NEW_SLUG, descriptions: 2, links: 3, restoresAlias: false }
      : { ok: true, slug: NEW_SLUG } })
  })
  return posted
}

async function typeSlug(page: Page, t: PageTarget) {
  await page.getByRole('button', { name: 'Rediger slug' }).click()
  await field(page, t).fill(NEW_SLUG)
}

const change = (page: Page) => page.locator('section', { has: page.locator('input[id$="-slug"]') }).getByRole('button', { name: 'Lagre', exact: true })

test.describe('changing a page\'s address', () => {
  for (const t of PAGES.filter(p => KINDS.includes(p.kind))) {
    test(`the ${t.kind} editor has the field, locked, with the address the page has`, async ({ page }) => {
      await open(page, t)
      await expect(field(page, t)).toHaveValue(t.slug)
      await expect(field(page, t)).not.toBeEditable()
    })
  }

  test('asks what will change, and goes to the new address once that is confirmed', async ({ page }) => {
    const posted = await open(page, PERSON)
    await typeSlug(page, PERSON)
    await change(page).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(`/person/${NEW_SLUG}`)
    expect(posted).toEqual([`/api/admin/person/${PERSON.slug}/rename-preview`])

    await dialog.getByRole('button', { name: 'Endre adressen' }).click()
    await expect(page).toHaveURL(new RegExp(`/person/${NEW_SLUG}#edit$`))   // still on the tab it was renamed from
    expect(posted.at(-1)).toBe(`/api/admin/person/${PERSON.slug}/rename`)
  })

  test('waits while something on the page is unsaved, and says what', async ({ page }) => {
    const posted = await open(page, PERSON)
    await page.locator('.edit-pane input[type="text"]').first().fill('Et annet navn')
    await typeSlug(page, PERSON)
    await change(page).click()

    await expect(page.getByText('Lagre eller angre først')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(posted).toEqual([])
  })
})

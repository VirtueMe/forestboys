import { expect, test } from '@playwright/test'

// A draft is marked in the lists an editor sees (#373). The server only sends a draft to an editor, so the list marks
// whatever row says `state: 'draft'`; a published row carries no mark.
test('the registre marks a draft with «Utkast», and a published row has no mark', async ({ page }) => {
  await page.route('**/api/**', route => route.fulfill({ status: 404, json: { error: 'not stubbed' } }))
  await page.route('**/auth/me', route => route.fulfill({ status: 401, json: { error: 'Not authenticated' } }))
  await page.route('**/api/site-settings/site', route => route.fulfill({ json: { name: 'Milorg 2 Utforsker', shortName: 'Milorg 2' } }))
  await page.route('**/api/neo4j/read', route => {
    const { name } = route.request().postDataJSON() as { name: string }
    const rows = name === 'registre.people'
      ? [{ name: 'Anna Utkast', slug: 'anna-utkast', state: 'draft' }, { name: 'Bjarne Publisert', slug: 'bjarne-publisert', state: 'published' }]
      : []
    return route.fulfill({ json: { rows } })
  })
  await page.goto('/registre')
  const draft = page.locator('.entry-row', { hasText: 'Anna Utkast' })
  await expect(draft.getByTestId('draft-badge')).toHaveText('Utkast')
  await expect(page.locator('.entry-row', { hasText: 'Bjarne Publisert' })).toBeVisible()
  await expect(page.locator('.entry-row', { hasText: 'Bjarne Publisert' }).getByTestId('draft-badge')).toHaveCount(0)
})

// The status filter (#373): Alle / Utkast / Publiserte, for an editor only, together with the other filters.
async function stubRegistre(page: import('@playwright/test').Page, role: 'admin' | null) {
  await page.route('**/api/**', route => route.fulfill({ status: 404, json: { error: 'not stubbed' } }))
  await page.route('**/auth/me', route => role
    ? route.fulfill({ json: { id: 'u', email: 'a@example.org', name: 'Admin', role } })
    : route.fulfill({ status: 401, json: { error: 'Not authenticated' } }))
  await page.route('**/api/site-settings/site', route => route.fulfill({ json: { name: 'Milorg 2 Utforsker', shortName: 'Milorg 2' } }))
  await page.route('**/api/neo4j/read', route => {
    const { name } = route.request().postDataJSON() as { name: string }
    const rows = name === 'registre.people'
      ? [
        { name: 'Anna Utkast', slug: 'anna-utkast', state: 'draft' },
        { name: 'Bjarne Publisert', slug: 'bjarne-publisert', state: 'published' },
        { name: 'Cato Utenstatus', slug: 'cato-utenstatus' },
      ]
      : []
    return route.fulfill({ json: { rows } })
  })
}

test('an editor can show only the drafts, or only what is published', async ({ page }) => {
  await stubRegistre(page, 'admin')
  await page.goto('/registre')
  const rows = page.locator('.entry-row')
  await expect(rows).toHaveCount(3)

  await page.getByTestId('draft-filter-draft').click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Anna Utkast')
  await expect(page.locator('.count-bar')).toContainText('Viser 1 av 3')

  await page.getByTestId('draft-filter-published').click()
  await expect(rows).toHaveCount(2)                                   // a row without state counts as published
  await expect(page.locator('.entry-row', { hasText: 'Anna Utkast' })).toHaveCount(0)

  await page.getByTestId('draft-filter-all').click()
  await expect(rows).toHaveCount(3)
})

test('a visitor has no status filter', async ({ page }) => {
  await stubRegistre(page, null)
  await page.goto('/registre')
  await expect(page.locator('.entry-row')).toHaveCount(3)
  await expect(page.getByTestId('draft-filter')).toHaveCount(0)
})

// A list stays mounted when the reader goes to another page (keep-alive), so a write made elsewhere (a duplicate, a new
// draft) has to be read again when the list is shown, not only after a reload (#375).
test('the registre reads again after an admin write made on another page', async ({ page }) => {
  let reads = 0
  await stubRegistre(page, 'admin')
  await page.route('**/api/neo4j/read', route => {
    const { name } = route.request().postDataJSON() as { name: string }
    if (name !== 'registre.people') return route.fallback()
    reads++
    const rows = [{ name: 'Anna Utkast', slug: 'anna-utkast', state: 'draft' }]
    if (reads > 1) rows.push({ name: 'Kopi Av Anna', slug: 'kopi-av-anna', state: 'draft' })
    return route.fulfill({ json: { rows } })
  })
  await page.route('**/api/admin/person/anna-utkast/duplicate', route => route.fulfill({ json: { ok: true, slug: 'kopi-av-anna' } }))
  await page.goto('/registre')
  await expect(page.locator('.entry-row', { hasText: 'Anna Utkast' })).toBeVisible()
  await expect(page.locator('.entry-row', { hasText: 'Kopi Av Anna' })).toHaveCount(0)

  await page.locator('a[href="/about"]').first().click()
  await expect(page).toHaveURL(/\/about$/)
  // The write goes through the app's own fetch helper, as the Dupliser button's does.
  await page.evaluate(async () => {
    const path = '/src/composables/useAuth.ts'
    const { authFetch } = await import(/* @vite-ignore */ path) as { authFetch: typeof fetch }
    await authFetch('/api/admin/person/anna-utkast/duplicate', { method: 'POST', body: '{}' })
  })
  await page.locator('a[href="/registre"]').first().click()
  await expect(page.locator('.entry-row', { hasText: 'Kopi Av Anna' })).toBeVisible()
  expect(reads).toBe(2)
})

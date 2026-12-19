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

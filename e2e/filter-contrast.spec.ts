import { expect, test } from '@playwright/test'
import { judgeText } from '../src/utils/contrast.ts'
import { collectTextSamples } from './helpers/collect.ts'

// Organisation and district colours are data, so no page fixture or design document can vouch for them (#246).
for (const colorScheme of ['light', 'dark'] as const) {
  test(`text on data colours is readable in the ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    await page.goto('/e2e/harness/filter.html')
    await expect(page.locator('.filter-panel .chip')).toHaveCount(20)
    await page.locator('#selects .custom-select-trigger').first().dispatchEvent('click')   // the option list; the panel's backdrop is on top
    await expect(page.locator('.custom-option')).toHaveCount(10)

    const samples = await collectTextSamples(page)
    expect(samples.map(s => s.text)).toEqual(expect.arrayContaining(['Lime', 'Lime valgt']))
    expect(judgeText(samples).violations).toEqual([])
  })
}

test('pill text follows a change of theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/e2e/harness/filter.html')
  await expect(page.locator('.type-pill', { hasText: 'Fokus' })).toBeVisible()
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(async () => judgeText(await collectTextSamples(page)).violations).toEqual([])
})

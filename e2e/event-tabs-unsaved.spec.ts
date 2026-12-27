import { expect, test, type Page } from '@playwright/test'
import { caretAtEndOf, settleSelection } from './helpers/editor.ts'
import { openRecordedEditMode } from './helpers/replay.ts'
import { PAGES } from './pages.ts'

// The event page's tabs (#609): what has not been saved is still there, and still unsaved, after a look at the
// preview. Rendered from the recorded operation page and answered as an admin (#140); nothing is saved.
const event = PAGES.find(p => p.kind === 'event')!

const tab     = (page: Page, name: 'Forhåndsvisning' | 'Rediger') => page.getByRole('button', { name, exact: true })
const summary = (page: Page) => page.getByTestId('save-row').locator('.save-summary-text')

test('unsaved text and list changes survive «Forhåndsvisning» and back', async ({ page }) => {
  await openRecordedEditMode(page, event)
  await page.locator('#edit-event-name').fill('Testnavn')
  await caretAtEndOf(page, 'Ma')
  await settleSelection(page)
  await page.keyboard.type(' (rettet)')
  await page.getByRole('button', { name: '+ Legg til avdeling' }).click()
  await page.getByPlaceholder('Søk avdeling…').fill('02-SOE')
  await page.getByRole('button', { name: '02-SOE' }).click()
  await expect(summary(page)).toHaveText('3 seksjoner har ulagrede endringer')

  await tab(page, 'Forhåndsvisning').click()
  await expect(page.locator('#edit-event-name')).toBeHidden()
  await expect(summary(page)).toHaveText('3 seksjoner har ulagrede endringer')

  await tab(page, 'Rediger').click()
  await expect(page.locator('#edit-event-name')).toHaveValue('Testnavn')
  await expect(page.locator('.pt-editable').getByText('(rettet)')).toBeVisible()
  await expect(page.locator('.membership-unit-name', { hasText: '02-SOE' })).toBeVisible()
  await expect(summary(page)).toHaveText('3 seksjoner har ulagrede endringer')
})

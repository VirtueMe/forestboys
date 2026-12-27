import { expect, test, type Page } from '@playwright/test'
import { replayPage } from './helpers/replay.ts'
import { PAGES } from './pages.ts'

// A publish or discard that is answered after the reader has gone on must not move them (#602).
const station = PAGES.find(p => p.kind === 'station')!
const location = PAGES.find(p => p.kind === 'location')!

async function answerLate(page: Page, action: 'publish' | 'discard', answerSlug: string, leave = true, target = station) {
  const API = `/api/admin/${target.kind}/${target.slug}`
  // The nav's map, or the page's own «Vis i kart», whose address keeps the slug.
  const link = target === station ? 'a[href="/map"]' : `a[href="/map/${target.slug}"]`
  let release = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  let pending = true
  await replayPage(page, target, { as: 'admin' })
  await page.route(new RegExp(`${API}(/working|/publish)$`), async route => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: { etag: 'e1', pending, editors: [], sections: null, links: [], notes: [], knownRank: null, changes: [], props: {} } })
    }
    await held
    pending = false
    return route.fulfill({ json: { ok: true, etag: 'e2', slug: answerSlug } })
  })
  await page.goto(target.path)
  const bar = page.getByTestId('working-bar')
  const sent = page.waitForRequest(r => r.method() !== 'GET' && r.url().includes(API))
  if (action === 'publish') await bar.getByTestId('publish-changes-btn').click()
  else {
    await bar.getByTestId('discard-btn').click()
    await bar.getByTestId('discard-confirm-btn').click()
  }
  await sent
  if (leave) {
    await page.locator(link).first().click()
    await expect(page).toHaveURL(/\/map/)
  }
  const answered = page.waitForResponse(r => r.request().method() !== 'GET' && r.url().includes(API))
  release()
  await answered
  if (!leave) return
  // Time for a redirect that should not come.
  await page.waitForTimeout(500)
  await expect(page).toHaveURL(/\/map/)
}

test.describe('leaving a page before its publish is answered', () => {
  test('a rename does not pull you back', async ({ page }) => {
    await answerLate(page, 'publish', 'nytt-navn')
  })

  test('a publish without a rename does not either', async ({ page }) => {
    await answerLate(page, 'publish', station.slug)
  })

  test('nor does a discard', async ({ page }) => {
    await answerLate(page, 'discard', station.slug)
  })

  test('staying on the page, a rename still moves you to the new address', async ({ page }) => {
    await answerLate(page, 'publish', 'nytt-navn', false)
    await expect(page).toHaveURL(/\/station\/nytt-navn$/)
  })

  test('back from «Vis i kart», the page shows what was published', async ({ page }) => {
    await answerLate(page, 'publish', location.slug, true, location)
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`${location.path}$`))
    await expect(page.getByTestId('working-bar')).toHaveCount(0)
  })

  test('back from «Vis i kart» after a rename, you get the new address', async ({ page }) => {
    await answerLate(page, 'publish', 'nytt-navn', true, location)
    await page.goBack()
    await expect(page).toHaveURL(/\/location\/nytt-navn$/)
  })
})

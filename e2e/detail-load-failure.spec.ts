import { expect, test, type Page } from '@playwright/test'
import { replayPage } from './helpers/replay.ts'
import { PAGES, type PageTarget } from './pages.ts'

/**
 * A detail page that could not load must not look like a page that does not exist (#514). The recorded pages answer every
 * query from their recording; a route registered after that wins, so a test can make one named query fail and leave the rest
 * as recorded.
 *
 * The seven kinds built on `DetailPage`. The event page has its own shell (#530).
 */
const KINDS = ['person', 'station', 'location', 'organization', 'unit', 'equipment', 'transport']
const DETAIL = PAGES.filter(p => KINDS.includes(p.kind))

/** The named queries of a kind are `<kind>.bySlug`, `<kind>.references`, …: the kind is the prefix. */
const entityQuery = (t: PageTarget) => `${t.kind}.bySlug`
const linksQuery  = (t: PageTarget) => `${t.kind}.references`

/** Make the named queries answer 500 until `failing` is emptied. Everything else goes on to the recording. */
async function failQueries(page: Page, failing: Set<string>) {
  await page.route('**/api/neo4j/read', route => {
    const body = route.request().postDataJSON() as { name: string }
    if (failing.has(body.name)) return route.fulfill({ status: 500, json: { error: `${body.name} failed` } })
    return route.fallback()
  })
}

const heading = (page: Page, t: PageTarget) => page.locator('h1').first().filter({ hasText: t.title })

test.describe('a detail page that could not load', () => {
  for (const target of DETAIL) {
    test.describe(`${target.kind} «${target.slug}»`, () => {
      test('says «kunne ikke laste» and never «ikke funnet» when the entity query fails, and a retry loads the page', async ({ page }) => {
        const failing = new Set([entityQuery(target)])
        const replay = await replayPage(page, target)
        await failQueries(page, failing)
        await page.goto(target.path)

        const error = page.getByTestId('load-error')
        await expect(error).toContainText('Kunne ikke laste siden')
        await expect(page.getByTestId('not-found')).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Prøv igjen' })).toBeVisible()

        failing.clear()
        await page.getByRole('button', { name: 'Prøv igjen' }).click()
        await expect(heading(page, target)).toBeVisible()
        await expect(page.getByTestId('load-error')).toHaveCount(0)
        expect(replay.warnings()).toEqual([])
      })

      test('names the part that failed, keeps the page, and says «kunne ikke lastes» where the part would have been', async ({ page }) => {
        const failing = new Set([linksQuery(target)])
        const replay = await replayPage(page, target)
        await failQueries(page, failing)
        await page.goto(target.path)

        await expect(heading(page, target)).toBeVisible()
        await expect(page.getByTestId('failed-parts')).toContainText('Dette kunne ikke lastes: lenker')
        await expect(page.getByTestId('load-error')).toHaveCount(0)
        // The section is in the page (the pane may keep it in a closed <details>), and does not say it is empty.
        await expect(page.getByText('Kunne ikke lastes.', { exact: true }).first()).toBeAttached()
        await expect(page.getByText('Ingen lenker registrert ennå.')).toHaveCount(0)
        // A visitor is not told about an editing mode they do not have.
        await expect(page.getByTestId('failed-parts')).not.toContainText('Redigering')

        failing.clear()
        await page.getByTestId('failed-parts').getByRole('button', { name: 'Prøv igjen' }).click()
        await expect(page.getByTestId('failed-parts')).toHaveCount(0)
        await expect(heading(page, target)).toBeVisible()
        expect(replay.warnings()).toEqual([])
      })

      test('still says «ikke funnet» for a slug the graph answered with no row', async ({ page }) => {
        await replayPage(page, target)                      // nothing is recorded for this slug: every query answers with no rows
        await page.goto(target.path.replace(/[^/]+$/, 'finnes-ikke-zz'))
        await expect(page.getByTestId('not-found')).toBeVisible()
        await expect(page.getByTestId('load-error')).toHaveCount(0)
      })

      test('an admin cannot open the edit mode while a part is missing, and can once it has loaded', async ({ page }) => {
        const failing = new Set([linksQuery(target)])
        await replayPage(page, target, { as: 'admin' })
        await failQueries(page, failing)
        await page.goto(target.path)

        const tab = page.getByRole('button', { name: 'Rediger', exact: true })
        await expect(tab).toBeDisabled()
        await expect(page.getByTestId('failed-parts')).toContainText('Redigering er slått av til alt er lastet')

        failing.clear()
        await page.getByTestId('failed-parts').getByRole('button', { name: 'Prøv igjen' }).click()
        await expect(tab).toBeEnabled()
        await tab.click()
        await expect(tab).toHaveClass(/active/)
      })
    })
  }

  test('a load that fails late, after the reader has gone on to another page, does not put an error over that page', async ({ page }) => {
    const target = PAGES.find(p => p.kind === 'person')!
    await replayPage(page, target)
    // A page nobody recorded, whose entity query answers with a failure after the reader has left it.
    await page.route('**/api/neo4j/read', async route => {
      const body = route.request().postDataJSON() as { name: string; params?: { slug?: string } }
      if (body.name !== 'person.bySlug' || body.params?.slug !== 'langsom-a') return route.fallback()
      await new Promise(done => setTimeout(done, 1500))
      return route.fulfill({ status: 500, json: { error: 'too late' } })
    })
    await page.goto('/person/langsom-a')
    await expect(page.getByText('Laster…')).toBeVisible()
    // The reader follows a link: the router goes to the recorded page while the first is still loading.
    await page.evaluate(() => {
      const app = (document.querySelector('#app') as unknown as { __vue_app__: { config: { globalProperties: { $router: { push(to: string): Promise<unknown> } } } } }).__vue_app__
      return app.config.globalProperties.$router.push('/person/bernt-balchen')
    })
    await expect(heading(page, target)).toBeVisible()

    await page.waitForTimeout(2200)                          // past the late failure
    await expect(heading(page, target)).toBeVisible()
    await expect(page.getByTestId('load-error')).toHaveCount(0)
  })

  test('a person page that opens in edit mode through a link is moved out of it while a part is missing', async ({ page }) => {
    const target = PAGES.find(p => p.kind === 'person')!
    const failing = new Set([linksQuery(target)])
    await replayPage(page, target, { as: 'admin' })
    await failQueries(page, failing)
    await page.goto(`${target.path}?expandEvent=anything`)      // the link that expands an event in the editor sets the edit mode

    await expect(page.getByTestId('failed-parts')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Forhåndsvisning', exact: true })).toHaveClass(/active/)
    await expect(page.getByRole('button', { name: 'Rediger', exact: true })).not.toHaveClass(/active/)
  })
})

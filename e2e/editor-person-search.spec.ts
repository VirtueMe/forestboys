import { expect, test, type Page } from '@playwright/test'
import { blocksOf, openEditor } from './helpers/editor.ts'

// The «@» of the text editor (#382): select a word, search for a person, pick one, and the word becomes a link to the person.
// The search is the named query `picker.personSearch` (editor only); the harness has no graph, so the answer is played here.

type Asked = { name: string; params: { q?: string } }

/** Answer `picker.personSearch` with the people whose name contains what was typed; remember what was asked. */
async function servePeople(page: Page, people: { slug: string; name: string }[], status = 200) {
  const asked: Asked[] = []
  await page.route('**/api/neo4j/read', route => {
    const body = route.request().postDataJSON() as Asked
    asked.push(body)
    if (status !== 200) return route.fulfill({ status, json: { error: 'No' } })
    const q = (body.params.q ?? '').toLowerCase()
    return route.fulfill({ json: { rows: people.filter(p => p.name.toLowerCase().includes(q)) } })
  })
  return asked
}

const PEOPLE = [
  { slug: 'leif-tronstad', name: 'Leif Tronstad' },
  { slug: 'leif-larsen', name: 'Leif «Shetlands-Larsen» Larsen' },
  { slug: 'martin-linge', name: 'Martin Linge' },
]

/** Select a word of the paragraph (the one under the click) and open the person search. Returns the selected text. */
async function openSearch(page: Page) {
  await page.locator('.pt-editable').getByText('Første avsnitt.').dblclick()
  const selected = await page.evaluate(() => (globalThis as unknown as { getSelection(): { toString(): string } }).getSelection().toString().trim())
  expect(selected).not.toBe('')
  await page.locator('.pt-tb-person').getByRole('button', { name: '@' }).click()
  await expect(page.locator('.pt-person-input')).toBeFocused()
  return selected
}

test.describe('the person search of the text editor', () => {
  test('finds people by what is typed, asking the named query, and picking one marks the selected word', async ({ page }) => {
    const asked = await servePeople(page, PEOPLE)
    await openEditor(page, 'paragraph')
    const selected = await openSearch(page)

    await page.locator('.pt-person-input').fill('leif')
    const results = page.locator('.pt-person-result')
    await expect(results).toHaveCount(2)
    await expect(results.first()).toContainText('Leif Tronstad')
    await expect(results.first()).toContainText('leif-tronstad')

    // The browser sends a name and a parameter, never Cypher.
    expect(asked.at(-1)).toEqual({ name: 'picker.personSearch', params: { q: 'leif' } })

    await results.first().click()
    await expect(page.locator('.pt-person-pop')).toHaveCount(0)

    await expect.poll(async () => {
      const [block] = await blocksOf(page)
      const def = block.markDefs?.find(d => d._type === 'person')
      const marked = block.children?.filter(c => def && c.marks?.includes(def._key)).map(c => c.text).join('')
      return { person: def && { slug: def.slug, name: def.name }, marked }
    }).toEqual({ person: { slug: 'leif-tronstad', name: 'Leif Tronstad' }, marked: selected })
  })

  test('asks nothing for fewer than two letters, and narrows as more are typed', async ({ page }) => {
    const asked = await servePeople(page, PEOPLE)
    await openEditor(page, 'paragraph')
    await openSearch(page)

    await page.locator('.pt-person-input').fill('l')
    await page.waitForTimeout(400)   // the search waits 150 ms after the last key
    expect(asked).toHaveLength(0)
    await expect(page.locator('.pt-person-result')).toHaveCount(0)

    await page.locator('.pt-person-input').fill('ling')
    await expect(page.locator('.pt-person-result')).toHaveCount(1)
    await expect(page.locator('.pt-person-result')).toContainText('Martin Linge')
  })

  test('a refused search (not signed in, or the server is down) shows no people and does not break the editor', async ({ page }) => {
    await servePeople(page, PEOPLE, 401)
    await openEditor(page, 'paragraph')
    await openSearch(page)

    await page.locator('.pt-person-input').fill('leif')
    await expect.poll(() => page.locator('.pt-person-result').count()).toBe(0)
    await expect(page.locator('.pt-person-input')).toBeVisible()
    expect((await blocksOf(page))[0].markDefs ?? []).toEqual([])
  })
})

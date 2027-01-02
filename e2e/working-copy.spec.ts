import { expect, test, type Page } from '@playwright/test'
import { replayPage } from './helpers/replay.ts'
import { PAGES } from './pages.ts'

// A person's saves go to a working copy (#539) that is published or discarded (#540). On the recorded person page,
// answered as an admin, with the working-copy endpoints stubbed: what is sent with each call, and what the page says.
const person = PAGES.find(p => p.kind === 'person')!
const API = `/api/admin/person/${person.slug}`
const EDITOR = { id: 'u', name: 'Kari Redaktør', at: '2026-12-23T10:00:00.000Z' }

interface Copy {
  etag: string | null
  secretName: string | null
  /** Every write the page sent: method, path and the version it was made from. */
  calls: [string, string, string | null][]
  /** The next save finds that someone else has saved. */
  conflict: boolean
}

async function open(page: Page, secretName: string | null = null): Promise<Copy> {
  const copy: Copy = { etag: secretName ? 'e1' : null, secretName, calls: [], conflict: false }
  // The recording first: routes registered later win, and these are the ones that count here.
  await replayPage(page, person, { as: 'admin' })
  await page.route(new RegExp(`${API}(/working|/publish|/sections)?(\\?.*)?$`), async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const method = request.method()
    if (method === 'GET' && path === `${API}/working`) {
      const pending = copy.secretName !== null
      return route.fulfill({ json: {
        etag: copy.etag, pending, editors: pending ? [EDITOR] : [], stamps: {}, sections: null, links: [], notes: [], knownRank: null,
        changes: pending ? [{ key: 'prop:secretName', at: 'field', target: 'secretName', action: 'change', label: 'Dekknavn', published: 'Elg', by: EDITOR }] : [],
        props: pending ? { secretName: { from: null, to: copy.secretName } } : {},
      } })
    }
    if (method === 'GET') return route.fallback()
    const change = new URL(request.url()).searchParams.get('change')
    copy.calls.push([method, change ? `${path}?change=${change}` : path, request.headers()['x-working-etag'] ?? null])
    if (method === 'PATCH' && copy.conflict) {
      copy.conflict = false
      copy.etag = 'other'
      return route.fulfill({ status: 409, json: { code: 'conflict', etag: 'other', error: 'Kari Redaktør har lagret i mellomtiden.' } })
    }
    if (method === 'PATCH') {
      copy.secretName = (request.postDataJSON() as { secretName: string }).secretName
      copy.etag = 'e2'
      return route.fulfill({ json: { ok: true, etag: 'e2', secretName: copy.secretName } })
    }
    copy.secretName = null
    copy.etag = 'e3'
    return route.fulfill({ json: { ok: true, etag: 'e3', slug: person.slug } })
  })
  await page.goto(person.path)
  await page.getByRole('button', { name: 'Rediger', exact: true }).click()
  await expect(page.locator('#edit-secretName')).toBeVisible()
  return copy
}

const bar     = (page: Page) => page.getByTestId('working-bar')
const field   = (page: Page) => page.locator('#edit-secretName')
const saveAll = (page: Page) => page.getByTestId('save-row').getByRole('button', { name: /Lagre/ }).last()

test.describe('a person with a working copy', () => {
  test('nothing saved: no bar', async ({ page }) => {
    await open(page)
    await expect(field(page)).toBeVisible()
    await expect(bar(page)).toHaveCount(0)
  })

  test('saved edits are shown, with who saved them', async ({ page }) => {
    await open(page, 'Lagret dekknavn')
    await expect(field(page)).toHaveValue('Lagret dekknavn')
    await expect(bar(page)).toContainText('Kari Redaktør')
  })

  test('a save shows the bar, and publishing sends the version the page has', async ({ page }) => {
    const copy = await open(page)
    await field(page).fill('Nytt dekknavn')
    await saveAll(page).click()
    await expect(bar(page)).toBeVisible()
    await bar(page).getByTestId('publish-changes-btn').click()
    await expect(bar(page)).toHaveCount(0)
    expect(copy.calls).toEqual([['PATCH', API, null], ['POST', `${API}/publish`, 'e2']])
  })

  test('discard asks first', async ({ page }) => {
    const copy = await open(page, 'Lagret dekknavn')
    await bar(page).getByTestId('discard-btn').click()
    expect(copy.calls).toEqual([])
    await bar(page).getByTestId('discard-confirm-btn').click()
    await expect(bar(page)).toHaveCount(0)
    await expect(field(page)).not.toHaveValue('Lagret dekknavn')
    expect(copy.calls).toEqual([['DELETE', `${API}/working`, 'e1']])
  })

  test('a refused save keeps what was typed, and the next one is made on the newer copy', async ({ page }) => {
    const copy = await open(page)
    copy.conflict = true
    await field(page).fill('Mitt dekknavn')
    await saveAll(page).click()
    await expect(page.getByText('har lagret i mellomtiden').first()).toBeVisible()
    await expect(field(page)).toHaveValue('Mitt dekknavn')
    await saveAll(page).click()
    await expect.poll(() => copy.calls.at(-1)).toEqual(['PATCH', API, 'other'])
  })

  test('a changed field is marked with the published value, and undone on its own', async ({ page }) => {
    const copy = await open(page, 'Ulv')
    const mark = page.getByTestId('change-mark')
    await expect(mark).toContainText('Kari Redaktør')
    await mark.getByText('Publisert').click()
    await expect(mark).toContainText('Elg')

    await mark.getByRole('button', { name: 'Angre endringen av Dekknavn' }).click()
    await expect(mark).toHaveCount(0)
    expect(copy.calls).toEqual([['DELETE', `${API}/working?change=prop:secretName`, 'e1']])
  })

  test('asking what a rename would change does not lose the version of the copy', async ({ page }) => {
    await open(page, 'Ulv')
    const sent: [string, string | null][] = []
    await page.route(new RegExp(`${API}/rename(-preview)?$`), route => {
      const path = new URL(route.request().url()).pathname
      sent.push([path, route.request().headers()['x-working-etag'] ?? null])
      return route.fulfill({ json: path.endsWith('preview')
        ? { ok: true, from: person.slug, to: 'ny-adresse', descriptions: 0, links: 0, restoresAlias: false }
        : { ok: true, saved: true, etag: 'e2' } })
    })
    await page.locator('#edit-person-slug').locator('xpath=..').getByRole('button').click()
    await page.locator('#edit-person-slug').fill('ny-adresse')
    await page.locator('section', { has: page.locator('#edit-person-slug') }).getByRole('button', { name: 'Lagre', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Endre adressen' }).click()
    await expect.poll(() => sent).toEqual([[`${API}/rename-preview`, 'e1'], [`${API}/rename`, 'e1']])
  })

  test('a publish refused for someone else\'s save shows theirs before it can be tried again', async ({ page }) => {
    const copy = await open(page, 'Ulv')
    await page.route(`**${API}/publish`, route => {
      copy.secretName = 'Rev'
      copy.etag = 'other'
      return route.fulfill({ status: 409, json: { code: 'conflict', etag: 'other', editors: [EDITOR], error: 'x' } })
    })
    await page.getByTestId('publish-changes-btn').click()
    await expect(bar(page)).toContainText('se gjennom endringene')
    await expect(field(page)).toHaveValue('Rev')
  })

  test('the published address can be typed back over a waiting one', async ({ page }) => {
    await open(page, 'Ulv')
    const sent: unknown[] = []
    await page.route(`**${API}/working`, route => route.request().method() !== 'GET' ? route.fallback() : route.fulfill({ json: {
      etag: 'e1', pending: true, editors: [EDITOR], stamps: {}, sections: null, links: [], notes: [], knownRank: null, changes: [],
      props: { slug: { from: person.slug, to: 'ny-adresse' } },
    } }))
    await page.route(new RegExp(`${API}/rename(-preview)?$`), route => {
      sent.push([new URL(route.request().url()).pathname, route.request().postDataJSON()])
      return route.fulfill({ json: { ok: true, saved: true, etag: 'e2' } })
    })
    await page.reload()
    await page.getByRole('button', { name: 'Rediger', exact: true }).click()
    const slug = page.locator('#edit-person-slug')
    await expect(slug).toHaveValue('ny-adresse')
    await slug.locator('xpath=..').getByRole('button').click()
    await slug.fill(person.slug)
    await page.locator('section', { has: slug }).getByRole('button', { name: 'Lagre', exact: true }).click()
    await expect.poll(() => sent).toEqual([[`${API}/rename`, { slug: person.slug }]])
  })

  test('a list that cannot be read again after an undo shuts editing, as on a first load', async ({ page }) => {
    await open(page, 'Ulv')
    await page.route('**/api/neo4j/read', route => (route.request().postDataJSON() as { name: string }).name === 'relation.personMemberships'
      ? route.fulfill({ status: 500, json: { error: 'down' } })
      : route.fallback())
    await page.getByRole('button', { name: 'Angre endringen av Dekknavn' }).click()
    await expect(page.getByText('Redigering er slått av')).not.toHaveCount(0)
  })
})

// A unit's saves go to a working copy too (#583).
test.describe('a unit with a working copy', () => {
  const unit = PAGES.find(p => p.kind === 'unit')!
  const api = `/api/admin/unit/${unit.slug}`

  test('a save and a publish carry the version, and the changes are marked', async ({ page }) => {
    const calls: [string, string, string | null, string | null][] = []
    let country: string | null = null
    await replayPage(page, unit, { as: 'admin' })
    await page.route(new RegExp(`${api}(/working|/publish|/members)?$`), async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      const method = request.method()
      if (method === 'GET' && path === `${api}/working`) {
        const pending = country !== null
        return route.fulfill({ json: {
          etag: pending ? 'e2' : null, pending, editors: pending ? [EDITOR] : [], stamps: {}, sections: null, notes: [], knownRank: null,
          props: pending ? { country: { from: null, to: country } } : {},
          links: pending ? [{ list: 'members', action: 'add', targetSlug: 'kari', targetName: 'Kari Medlem', edgeId: null, fields: {} }] : [],
          changes: pending ? [
            { key: 'prop:country', at: 'field', target: 'country', action: 'change', label: 'Land', published: null, by: EDITOR },
            { key: 'edge:MEMBER_OF:Person:k', at: 'members', target: 'kari', action: 'add', label: 'Kari Medlem', published: null, by: EDITOR },
          ] : [],
        } })
      }
      if (method === 'GET') return route.fallback()
      calls.push([method, path, request.headers()['x-working-etag'] ?? null, request.headers()['x-working-unit'] ?? null])
      if (method === 'PATCH') {
        country = (request.postDataJSON() as { country: string }).country
        return route.fulfill({ json: { ok: true, etag: 'e2', country } })
      }
      country = null
      return route.fulfill({ json: { ok: true, etag: 'e3', slug: unit.slug } })
    })
    await page.goto(unit.path)
    await page.getByRole('button', { name: 'Rediger', exact: true }).click()

    await page.locator('#edit-unit-country').fill('England')
    await saveAll(page).click()
    await expect(bar(page)).toContainText('Kari Redaktør')

    // On reload the saved field and member are laid over the published page, each marked.
    await page.reload()
    await page.getByRole('button', { name: 'Rediger', exact: true }).click()
    await expect(page.locator('#edit-unit-country')).toHaveValue('England')
    await expect(page.getByText('Kari Medlem').first()).toBeVisible()
    await expect(page.getByTestId('change-mark')).toHaveCount(2)

    await bar(page).getByTestId('publish-changes-btn').click()
    await expect(bar(page)).toHaveCount(0)
    expect(calls).toEqual([['PATCH', api, null, unit.slug], ['POST', `${api}/publish`, 'e2', unit.slug]])
  })
})

// And a station's (#585): the scalar fields and the other names, which are saved as one list.
test.describe('a station with a working copy', () => {
  const station = PAGES.find(p => p.kind === 'station')!
  const api = `/api/admin/station/${station.slug}`

  test('a save and a publish carry the version, and the changes are marked', async ({ page }) => {
    const calls: [string, string, string | null, string | null][] = []
    let funksjon: string | null = null
    await replayPage(page, station, { as: 'admin' })
    await page.route(new RegExp(`${api}(/working|/publish|/names)?$`), async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      const method = request.method()
      if (method === 'GET' && path === `${api}/working`) {
        const pending = funksjon !== null
        return route.fulfill({ json: {
          etag: pending ? 'e2' : null, pending, editors: pending ? [EDITOR] : [], stamps: {}, sections: null, notes: [], links: [], knownRank: null,
          props: pending ? { type: { from: null, to: funksjon } } : {},
          names: pending ? [{ id: 'n1', value: 'STS 0', type: 'alias', from: null, fromAbout: false, to: null, toAbout: false, sourceRefs: [] }] : null,
          changes: pending ? [
            { key: 'prop:type', at: 'field', target: 'type', action: 'change', label: 'Funksjon', published: null, by: EDITOR },
            { key: 'set-names', at: 'names', action: 'change', label: 'Andre navn', published: null, by: EDITOR },
          ] : [],
        } })
      }
      if (method === 'GET') return route.fallback()
      calls.push([method, path, request.headers()['x-working-etag'] ?? null, request.headers()['x-working-station'] ?? null])
      if (method === 'PATCH') {
        funksjon = (request.postDataJSON() as { type: string }).type
        return route.fulfill({ json: { ok: true, etag: 'e2', type: funksjon } })
      }
      funksjon = null
      return route.fulfill({ json: { ok: true, etag: 'e3', slug: station.slug } })
    })
    await page.goto(station.path)
    await page.getByRole('button', { name: 'Rediger', exact: true }).click()

    await page.locator('#edit-station-type').fill('radiostasjon')
    await saveAll(page).click()
    await expect(bar(page)).toContainText('Kari Redaktør')

    await page.reload()
    await page.getByRole('button', { name: 'Rediger', exact: true }).click()
    await expect(page.locator('#edit-station-type')).toHaveValue('radiostasjon')
    await expect(page.getByLabel('Navn 1', { exact: true })).toHaveValue('STS 0')
    await expect(page.getByTestId('change-mark')).toHaveCount(2)

    await bar(page).getByTestId('publish-changes-btn').click()
    await expect(bar(page)).toHaveCount(0)
    expect(calls).toEqual([['PATCH', api, null, station.slug], ['POST', `${api}/publish`, 'e2', station.slug]])
  })
})

// And an operation's (#584): the page is the panel on /events, and its lists are saved by their own endpoints.
test.describe('an operation with a working copy', () => {
  const event = PAGES.find(p => p.kind === 'event')!
  const api = `/api/admin/event/${event.slug}`

  test('a save and a publish carry the version, and the changes are marked', async ({ page }) => {
    const calls: [string, string, string | null, string | null][] = []
    let name: string | null = null
    await replayPage(page, event, { as: 'admin' })
    await page.route(new RegExp(`${api}(/working|/publish)?$`), async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      const method = request.method()
      if (method === 'GET' && path === `${api}/working`) {
        const pending = name !== null
        return route.fulfill({ json: {
          etag: pending ? 'e2' : null, pending, editors: pending ? [EDITOR] : [], stamps: {}, sections: null, notes: [], knownRank: null,
          props: pending ? { codeName: { from: event.title, to: name } } : {},
          links: pending ? [{ list: 'people', action: 'add', targetSlug: 'kari', targetName: 'Kari Deltaker', edgeId: null, fields: {} }] : [],
          changes: pending ? [
            { key: 'prop:codeName', at: 'field', target: 'codeName', action: 'change', label: 'Navn', published: event.title, by: EDITOR },
            { key: 'edge:PARTICIPATED_IN:Person:k', at: 'people', target: 'kari', action: 'add', label: 'Kari Deltaker', published: null, by: EDITOR },
          ] : [],
        } })
      }
      if (method === 'GET') return route.fallback()
      calls.push([method, path, request.headers()['x-working-etag'] ?? null, request.headers()['x-working-operation'] ?? null])
      if (method === 'PATCH') {
        name = (request.postDataJSON() as { name: string }).name
        return route.fulfill({ json: { ok: true, etag: 'e2', kind: 'operation', slug: event.slug, name } })
      }
      name = null
      return route.fulfill({ json: { ok: true, etag: 'e3', slug: event.slug } })
    })
    await page.goto(event.path)
    await page.getByRole('button', { name: 'Rediger', exact: true }).click()

    await page.locator('#edit-event-name').fill('Operasjon Anker')
    await page.getByRole('button', { name: /^Lagre/ }).last().click()
    await expect(bar(page)).toContainText('Kari Redaktør')

    // On reload the saved name and participant are laid over the published page, each marked.
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Operasjon Anker' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Kari Deltaker' })).toBeVisible()
    await page.getByRole('button', { name: 'Rediger', exact: true }).click()
    await expect(page.locator('#edit-event-name')).toHaveValue('Operasjon Anker')
    await expect(page.getByTestId('change-mark')).toHaveCount(2)

    // Publishing reads the page again: what is typed and not saved stops it.
    await page.locator('#edit-event-date').fill('1944-05-02')
    await bar(page).getByTestId('publish-changes-btn').click()
    await expect(bar(page)).toContainText('Lagre eller angre først')
    await expect(page.locator('#edit-event-date')).toHaveValue('1944-05-02')
    expect(calls).toHaveLength(1)
    await page.getByTestId('save-row').getByRole('button', { name: /enheter|ulagrede/ }).click()
    await page.getByTestId('save-row').getByRole('button', { name: 'Angre' }).click()

    await bar(page).getByTestId('publish-changes-btn').click()
    await expect(bar(page)).toHaveCount(0)
    expect(calls).toEqual([['PATCH', api, null, event.slug], ['POST', `${api}/publish`, 'e2', event.slug]])
  })
})

// And an incident's (#610). No incident is recorded: the operation's page is answered as one.
test.describe('an incident with a working copy', () => {
  const event = PAGES.find(p => p.kind === 'event')!
  const api = `/api/admin/event/${event.slug}`

  test('a save carries the version, and the saved title and place are shown', async ({ page }) => {
    const calls: [string, string, string | null, string | null][] = []
    let name: string | null = null
    await replayPage(page, event, { as: 'admin' })
    await page.route('**/api/neo4j/read', async route => {
      const body = route.request().postDataJSON() as { name: string; params?: Record<string, unknown> }
      const incident = { kind: 'incident', title: event.title, name: event.title, date: '1944-05-01' }
      if (body.name === 'event.bySlug' || body.name === 'event.head') return route.fulfill({ json: { rows: [incident] } })
      if (body.name.startsWith('event.incident') || body.name.startsWith('relation.') || body.name.startsWith('picker.')) return route.fulfill({ json: { rows: [] } })
      return route.fallback()
    })
    await page.route(new RegExp(`${api}(/working)?$`), async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      const method = request.method()
      if (method === 'GET' && path === `${api}/working`) {
        const pending = name !== null
        return route.fulfill({ json: {
          etag: pending ? 'e2' : null, pending, editors: pending ? [EDITOR] : [], stamps: {}, sections: null, notes: [], knownRank: null,
          props: pending ? { title: { from: event.title, to: name } } : {},
          links: pending ? [{ list: 'atLocation', action: 'add', targetSlug: 'her', targetName: 'Her Gård', edgeId: null, fields: {} }] : [],
          changes: pending ? [{ key: 'prop:title', at: 'field', target: 'title', action: 'change', label: 'Navn', published: event.title, by: EDITOR }] : [],
        } })
      }
      if (method === 'GET') return route.fallback()
      calls.push([method, path, request.headers()['x-working-etag'] ?? null, request.headers()['x-working-operation'] ?? null])
      name = (request.postDataJSON() as { name: string }).name
      return route.fulfill({ json: { ok: true, etag: 'e2', kind: 'incident', slug: event.slug, name } })
    })
    await page.goto(event.path)
    await page.getByRole('button', { name: 'Rediger', exact: true }).click()

    await page.locator('#edit-event-name').fill('Arrestasjonen')
    await page.getByRole('button', { name: /^Lagre/ }).last().click()
    await expect(bar(page)).toContainText('Kari Redaktør')
    expect(calls).toEqual([['PATCH', api, null, event.slug]])

    await page.reload()
    await expect(page.getByRole('heading', { name: 'Arrestasjonen' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Her Gård' })).toBeVisible()
    await page.getByRole('button', { name: 'Rediger', exact: true }).click()
    await expect(page.locator('#edit-event-name')).toHaveValue('Arrestasjonen')
    await expect(page.getByTestId('change-mark')).toHaveCount(1)
  })
})

// And a transport's and a piece of equipment's (#626), and an organization's (#627): a field, and a list of its own.
for (const c of [
  { kind: 'transport', header: 'x-working-transport', field: '#edit-transport-unit', prop: 'unit', label: 'Enhet', list: 'crew', type: 'CREW_OF', target: 'kari', name: 'Kari Mannskap' },
  { kind: 'equipment', header: 'x-working-equipmenttype', field: '#edit-equipment-period', prop: 'period', label: 'Periode', list: 'paired', type: 'PAIRED_WITH', target: 'eureka', name: 'Eureka Prøve' },
  { kind: 'organization', header: 'x-working-organization', field: '#edit-country', prop: 'country', label: 'Land', list: 'operations', type: 'ORCHESTRATED_BY', target: 'proveop', name: 'Prøveoperasjonen' },
] as const) {
  test.describe(`the ${c.kind} page with a working copy`, () => {
    const target = PAGES.find(p => p.kind === c.kind)!
    const api = `/api/admin/${c.kind}/${target.slug}`

    test('a save and a publish carry the version, and the changes are marked', async ({ page }) => {
      const calls: [string, string, string | null, string | null][] = []
      let value: string | null = null
      await replayPage(page, target, { as: 'admin' })
      await page.route(new RegExp(`${api}(/working|/publish)?$`), async route => {
        const request = route.request()
        const path = new URL(request.url()).pathname
        const method = request.method()
        if (method === 'GET' && path === `${api}/working`) {
          const pending = value !== null
          return route.fulfill({ json: {
            etag: pending ? 'e2' : null, pending, editors: pending ? [EDITOR] : [], stamps: {}, sections: null, notes: [], knownRank: null,
            props: pending ? { [c.prop]: { from: null, to: value } } : {},
            links: pending ? [{ list: c.list, action: 'add', targetSlug: c.target, targetName: c.name, edgeId: null, fields: {} }] : [],
            changes: pending ? [
              { key: `prop:${c.prop}`, at: 'field', target: c.prop, action: 'change', label: c.label, published: null, by: EDITOR },
              { key: `edge:${c.type}:k`, at: c.list, target: c.target, action: 'add', label: c.name, published: null, by: EDITOR },
            ] : [],
          } })
        }
        if (method === 'GET') return route.fallback()
        calls.push([method, path, request.headers()['x-working-etag'] ?? null, request.headers()[c.header] ?? null])
        if (method === 'PATCH') {
          value = (request.postDataJSON() as Record<string, string>)[c.prop]
          return route.fulfill({ json: { ok: true, etag: 'e2', [c.prop]: value } })
        }
        value = null
        return route.fulfill({ json: { ok: true, etag: 'e3', slug: target.slug } })
      })
      await page.goto(target.path)
      await page.getByRole('button', { name: 'Rediger', exact: true }).click()

      await page.locator(c.field).fill('prøveverdi')
      await saveAll(page).click()
      await expect(bar(page)).toContainText('Kari Redaktør')

      // On reload the saved field and link are laid over the published page, each marked.
      await page.reload()
      await page.getByRole('button', { name: 'Rediger', exact: true }).click()
      await expect(page.locator(c.field)).toHaveValue('prøveverdi')
      await expect(page.getByText(c.name).first()).toBeVisible()
      await expect(page.getByTestId('change-mark')).toHaveCount(2)

      await bar(page).getByTestId('publish-changes-btn').click()
      await expect(bar(page)).toHaveCount(0)
      expect(calls).toEqual([['PATCH', api, null, target.slug], ['POST', `${api}/publish`, 'e2', target.slug]])
    })
  })
}

// An outline has no recording (#158): its queries are answered here (#628).
test.describe('an outline with a working copy', () => {
  const slug = 'zz-oversikt'
  const api = `/api/admin/outline/${slug}`

  test('shows what waits, says the analysis reads the published text, and publishes on the version seen', async ({ page }) => {
    const calls: [string, string, string | null][] = []
    let pending = true
    await replayPage(page, PAGES.find(p => p.kind === 'event')!, { as: 'admin' })
    await page.route('**/api/neo4j/read', route => {
      const { name } = route.request().postDataJSON() as { name: string }
      return route.fulfill({ json: { rows: name === 'outline.bySlug' ? [{ slug, canonicalName: 'Oversikt ZZ', sanityRev: null }] : [] } })
    })
    await page.route(new RegExp(`${api}(/working|/publish)$`), async route => {
      const request = route.request()
      if (request.method() === 'GET') return route.fulfill({ json: {
        etag: pending ? 'e1' : null, pending, editors: pending ? [EDITOR] : [], stamps: {}, props: {}, sections: null, notes: [], knownRank: null,
        links: pending ? [{ list: 'people', action: 'add', targetSlug: 'kari', targetName: 'Kari Omtalt', edgeId: null, fields: {} }] : [],
        changes: pending ? [{ key: 'edge:MENTIONS:k', at: 'people', target: 'kari', action: 'add', label: 'Kari Omtalt', published: null, by: EDITOR }] : [],
      } })
      calls.push([request.method(), new URL(request.url()).pathname, request.headers()['x-working-etag'] ?? null])
      pending = false
      return route.fulfill({ json: { ok: true, etag: 'e2', slug } })
    })
    await page.goto(`/outlines/${slug}`)
    await expect(page.getByRole('link', { name: 'Kari Omtalt' })).toBeVisible()
    await page.getByRole('button', { name: 'Rediger', exact: true }).click()
    await expect(page.getByText('Analysen leser den publiserte teksten')).toBeVisible()
    await expect(page.getByTestId('change-mark')).toHaveCount(1)

    await bar(page).getByTestId('publish-changes-btn').click()
    await expect(bar(page)).toHaveCount(0)
    expect(calls).toEqual([['POST', `${api}/publish`, 'e1']])
  })
})

// The history tab (#520): the versions, one compared with the page as it is, and a restore.
test.describe('the history of a page', () => {
  const organization = PAGES.find(p => p.kind === 'organization')!
  const api = `/api/admin/organization/${organization.slug}/history`
  const at = '2027-01-01T10:00:00.000Z'
  const content = (country: string, text: string) => ({
    props: { country }, names: [],
    sections: [{ order: 1, content: JSON.stringify([{ _type: 'block', _key: 'k', children: [{ _type: 'span', _key: 's', text }] }]), citations: [], sourcedFromId: null }],
  })

  test('shows what differs and restores a version after asking', async ({ page }) => {
    const restores: string[] = []
    await replayPage(page, organization, { as: 'admin' })
    await page.route(new RegExp(`${api}(/.*)?$`), route => {
      const request = route.request()
      if (request.method() === 'POST') {
        restores.push(new URL(request.url()).pathname)
        return route.fulfill({ json: { ok: true, applied: [] } })
      }
      const row = { at, actor: 'Kari Redaktør', channel: 'editor', state: 'published', summary: 'Land: tomt → Norge' }
      if (new URL(request.url()).pathname === api) return route.fulfill({ json: { revisions: [row] } })
      return route.fulfill({ json: { revision: { ...row, ...content('Sverige', 'Gammel tekst') }, current: content('Norge', 'Ny tekst'), waiting: ['Ola Redaktør'] } })
    })
    await page.goto(organization.path)
    await page.getByRole('button', { name: 'Historikk' }).click()
    await page.getByTestId('revision').getByRole('button', { name: /Kari Redaktør/ }).click()
    await expect(page.locator('.history-diff del').first()).toHaveText('Sverige')
    await expect(page.locator('.history-diff ins').first()).toHaveText('Norge')

    let asked = ''
    page.once('dialog', d => { asked = d.message(); void d.accept() })
    await page.getByRole('button', { name: 'Gjenopprett denne versjonen' }).click()
    await expect.poll(() => restores).toEqual([`${api}/${encodeURIComponent(at)}`])
    expect(asked).toContain('Upubliserte endringer av Ola Redaktør blir slettet')
  })
})

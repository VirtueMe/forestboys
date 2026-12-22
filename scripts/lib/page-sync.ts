/**
 * The Sanity → graph sync of the start page and the about page (#535): `home`, `aboutUs` and `partner` into the
 * `Card`s of `Page` `home` and `about`.
 *
 * Sanity is the master until the cutover, so here it wins: what the admin pages changed on one of these cards is written
 * over. That is the opposite of the other syncs, and why there are no `_sha` stamps and no conflicts. A card carries
 * `sanityKey`, the Sanity item it stands for; a card without one that matches nothing is the admin's own, and is left.
 * A card is written only when its title, text, picture or place differs; keys and how the text is cut into sections do not
 * count. `layout`, `kind` and `headingLevel` are ours and are set on a new card only.
 */

import { API, type Doc } from './person-sync.ts'
import { imageSources, type ImageSource } from './person-rule.ts'
import { importedBlocks } from './description-sync.ts'
import { stableJson } from './sanity-sha.ts'

export type PageName = 'home' | 'about'

/** What a card should be, from Sanity. */
export interface WantedCard {
  page:     PageName
  /** Which Sanity item: `home:<_key>`, `home:description`, `aboutUs:description`, `partner:<_id>`. */
  key:      string
  /** The id the April import gave the card at this place; how a card without `sanityKey` is recognised. */
  importId: string
  title:    string
  blocks:   Block[]
  image:    ImageSource | null
  order:    number
  create:   { section: 'top' | 'middle' | 'bottom', sectionOrder: number, type: string, kind: 'card' | 'text', layout: string, headingLevel: number | null }
}

export interface GraphCard {
  /** Our name of the page, not its slug. */
  page:      PageName
  id:        string
  sanityKey: string | null
  title:     string | null
  order:     number
  hero:      string | null
  /** `content` of each Description, in order. */
  contents:  string[]
}

interface Span  { _type: string, text?: string, marks?: string[] }
export interface Block { _type: string, style?: string, listItem?: string, level?: number, children?: Span[], markDefs?: { _key: string, href?: string }[], [k: string]: unknown }

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const layoutFor = (count: number) => ({ 1: 'full', 2: 'half', 3: 'third' } as Record<number, string>)[count] ?? 'quarter'

/** A description's blocks, as every other sync imports them. */
const blocksOf = (d: Record<string, unknown>): Block[] => (importedBlocks({ ...d, _id: '', _updatedAt: '' }) ?? []) as Block[]

/** The about text opens with its heading as a line of its own; the card shows that line as its title. */
export function splitHeading(blocks: Block[]): { title: string, blocks: Block[] } {
  const [first, ...rest] = blocks
  const span = first?.children?.[0]
  const m = /^([^\n]{1,80})\n\s*\n/.exec(span?.text ?? '')
  if (!m) return { title: '', blocks }
  const children = [{ ...span!, text: span!.text!.slice(m[0].length) }, ...first.children!.slice(1)]
  return { title: m[1].trim(), blocks: [{ ...first, children }, ...rest] }
}

interface SanityCard { _key: string, title?: unknown, description?: unknown, image?: unknown }

export interface PageDocs { home: Doc, about: Doc, partners: Doc[] }

/** The cards the two pages should hold. Ordering follows Sanity: top cards, the text, bottom cards; partners by id, as imported. */
export function wantedCards({ home, about, partners }: PageDocs): WantedCard[] {
  const out: WantedCard[] = []
  const add = (page: PageName, key: string, title: string, blocks: Block[], image: unknown,
    create: Omit<WantedCard['create'], 'headingLevel'> & { headingLevel?: number }) => {
    const order = out.filter(c => c.page === page).length + 1
    out.push({
      page, key, title, blocks, order, importId: `card:${page}:${order}`,
      image: imageSources(image ? [image] : [])[0] ?? null,
      create: { headingLevel: null, ...create },
    })
  }
  const section = (cards: unknown, where: 'top' | 'bottom') => {
    const list = (Array.isArray(cards) ? cards : []) as SanityCard[]
    list.forEach((c, i) => add('home', `home:${c._key}`, str(c.title), blocksOf({ description: c.description }), c.image,
      { section: where, sectionOrder: i + 1, type: 'hero', kind: 'card', layout: layoutFor(list.length) }))
  }

  section(home.topCards, 'top')
  if (str(home.description)) add('home', 'home:description', str(home.description), [], null,
    { section: 'middle', sectionOrder: 1, type: 'prose', kind: 'text', layout: 'full', headingLevel: 1 })
  section(home.bottomCards, 'bottom')

  const text = splitHeading(blocksOf({ description: about.description }))
  add('about', 'aboutUs:description', text.title, text.blocks, null, { section: 'middle', sectionOrder: 1, type: 'prose', kind: 'text', layout: 'full' })
  ;[...partners].sort((a, b) => a._id.localeCompare(b._id)).forEach((p, i) => add('about', `partner:${p._id}`, str(p.title),
    blocksOf({ description: p.description }), p.image,
    { section: 'bottom', sectionOrder: i + 1, type: 'partner', kind: 'card', layout: layoutFor(partners.length) }))
  return out
}

/** The text and its links, without what two equal texts may differ in: keys, the cut into spans, blanks at a block's ends. */
export function comparable(blocks: Block[]): string {
  return stableJson(blocks.flatMap((b): unknown[] => {
    if (b._type !== 'block') return [{ ...b, _key: undefined }]
    const spans: [string, string[]][] = []
    for (const s of b.children ?? []) {
      const marks = (s.marks ?? []).map(m => b.markDefs?.find(d => d._key === m)?.href ?? m).sort()
      const last = spans.at(-1)
      if (last && stableJson(last[1]) === stableJson(marks)) last[0] += s.text ?? ''
      else spans.push([s.text ?? '', marks])
    }
    if (spans.length) { spans[0][0] = spans[0][0].trimStart(); spans.at(-1)![0] = spans.at(-1)![0].trimEnd() }
    const kept = spans.filter(([t]) => t !== '')
    return kept.length ? [[b.style ?? 'normal', b.listItem ?? '', b.level ?? 0, kept]] : []
  }))
}

const graphBlocks = (contents: string[]): Block[] => contents.flatMap(c => {
  try { const v = JSON.parse(c); return Array.isArray(v) ? v as Block[] : [] } catch { return [{ _type: 'unreadable', raw: c }] }
})

export type CardChange = 'title' | 'text' | 'picture' | 'order'

export interface PagePlan {
  /** Cards to write. `changes` is empty when only `sanityKey` is missing. */
  update: { id: string, wanted: WantedCard, changes: CardChange[] }[]
  create: { id: string, wanted: WantedCard }[]
  /** Cards whose Sanity item is gone. */
  remove: GraphCard[]
  /** The admin's own cards: listed, not touched. */
  own:    GraphCard[]
}

export function planPages(wanted: WantedCard[], graph: GraphCard[]): PagePlan {
  const plan: PagePlan = { update: [], create: [], remove: [], own: [] }
  const taken = new Set<GraphCard>()
  const claim = (w: WantedCard, found: (g: GraphCard) => boolean) => {
    const g = graph.find(g => g.page === w.page && !taken.has(g) && found(g))
    if (g) taken.add(g)
    return g
  }
  // Three passes, so a weaker match never takes a card that another item holds by a stronger one.
  const match = new Map<WantedCard, GraphCard | undefined>()
  for (const w of wanted) match.set(w, claim(w, g => g.sanityKey === w.key))
  for (const w of wanted) if (!match.get(w)) match.set(w, claim(w, g => !g.sanityKey && w.title !== '' && str(g.title) === w.title))
  for (const w of wanted) if (!match.get(w)) match.set(w, claim(w, g => !g.sanityKey && g.id === w.importId))

  const ids = new Set(graph.map(g => g.id))
  for (const w of wanted) {
    const g = match.get(w)
    if (!g) {
      const id = ids.has(w.importId) ? `card:${w.page}:s-${w.key.split(':')[1]}` : w.importId
      ids.add(id)
      plan.create.push({ id, wanted: w })
      continue
    }
    const changes: CardChange[] = []
    if (str(g.title) !== w.title) changes.push('title')
    if (comparable(graphBlocks(g.contents)) !== comparable(w.blocks)) changes.push('text')
    if (g.hero !== (w.image?.id ?? null)) changes.push('picture')
    if (g.order !== w.order) changes.push('order')
    if (changes.length || g.sanityKey !== w.key) plan.update.push({ id: g.id, wanted: w, changes })
  }
  for (const g of graph) if (!taken.has(g)) (g.sanityKey ? plan.remove : plan.own).push(g)
  return plan
}

/* ── Sanity ───────────────────────────────────────────────── */

export async function fetchSanityPages(): Promise<PageDocs> {
  const url = new URL(API)
  url.searchParams.set('query', `*[_type in ["home", "aboutUs", "partner"] && !(_id in path("drafts.**"))] | order(_id asc)`)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Sanity ${res.status}`)
  return pageDocs((await res.json() as { result: (Doc & { _type: string })[] }).result)
}

/** A missing document is a failed read, not an empty page: without this the sync would delete every card. */
export function pageDocs(docs: (Doc & { _type: string })[]): PageDocs {
  const home = docs.find(d => d._type === 'home'), about = docs.find(d => d._type === 'aboutUs')
  const partners = docs.filter(d => d._type === 'partner')
  if (!home || !about || !partners.length) throw new Error(`Sanity answered without ${!home ? 'the home page' : !about ? 'the about page' : 'any partner'}`)
  return { home, about, partners }
}

/* ── Graph ────────────────────────────────────────────────── */

/** A row of `graphQuery` as a card. `pages` maps our two page names to the `Page` slugs, so a test can use its own. */
export function toGraphCard(row: Record<string, unknown>, pages: Record<PageName, string>): GraphCard {
  const page = (Object.keys(pages) as PageName[]).find(n => pages[n] === row.slug)!
  const order = row.order as number | { toNumber(): number }
  return { ...(row as unknown as GraphCard), page, order: typeof order === 'number' ? order : order.toNumber() }
}

export const graphQuery = `
  MATCH (p:Page)-[:HAS_CARD]->(c:Card) WHERE p.slug IN $slugs
  OPTIONAL MATCH (c)-[:HAS_CONTENT]->(d:Description)
  WITH p, c, d ORDER BY d.order
  WITH p, c, [x IN collect(d.content) WHERE x IS NOT NULL] AS contents
  RETURN p.slug AS slug, c.id AS id, c.sanityKey AS sanityKey, c.title AS title, toInteger(c.order) AS order,
         head([(c)-[:HAS_HERO_IMAGE]->(i:Source) | i.id]) AS hero, contents`

export const backupQuery = `
  MATCH (p:Page)-[:HAS_CARD]->(c:Card) WHERE p.slug IN $slugs
  RETURN p.slug AS page, properties(c) AS card,
         [(c)-[:HAS_HERO_IMAGE]->(i:Source) | i.id] AS hero,
         [(c)-[:HAS_CONTENT]->(d:Description) | {
           description: properties(d),
           cites:       [(d)-[r:CITES]->(s:Source) | {source: s.id, inline: r.inline}],
           sourcedFrom: [(d)-[:SOURCED_FROM]->(s:Source) | s.id] }] AS sections`

const createCards = `
  UNWIND $rows AS row
  MATCH (p:Page {slug: row.slug})
  CREATE (p)-[:HAS_CARD]->(c:Card {id: row.id})
  SET c += row.props`

const setProps = `
  UNWIND $rows AS row
  MATCH (:Page {slug: row.slug})-[:HAS_CARD]->(c:Card {id: row.id})
  SET c += row.props`

/** One section: Sanity has one text per card. The old sections go, with their citations (they are in the backup). */
const setText = `
  UNWIND $rows AS row
  MATCH (:Page {slug: row.slug})-[:HAS_CARD]->(c:Card {id: row.id})
  CALL { WITH c OPTIONAL MATCH (c)-[:HAS_CONTENT]->(d:Description) DETACH DELETE d }
  FOREACH (_ IN CASE WHEN row.content IS NULL THEN [] ELSE [1] END |
    CREATE (c)-[:HAS_CONTENT]->(:Description {id: row.descId, order: 1, content: row.content}))`

const setPicture = `
  UNWIND $rows AS row
  MATCH (:Page {slug: row.slug})-[:HAS_CARD]->(c:Card {id: row.id})
  CALL { WITH c OPTIONAL MATCH (c)-[r:HAS_HERO_IMAGE]->() DELETE r }
  SET c.heroImageRef = row.image.id
  FOREACH (img IN CASE WHEN row.image IS NULL THEN [] ELSE [row.image] END |
    MERGE (s:Source {id: img.id})
      ON CREATE SET s.type = 'photograph', s.url = img.url, s.sanityAssetRef = img.assetRef, s.state = 'published'
    MERGE (c)-[:HAS_HERO_IMAGE]->(s))`

const removeCards = `
  UNWIND $rows AS row
  MATCH (:Page {slug: row.slug})-[:HAS_CARD]->(c:Card {id: row.id})
  OPTIONAL MATCH (c)-[:HAS_CONTENT]->(d:Description)
  DETACH DELETE d, c`

/** The writes of a plan, in the order they must run: all in one transaction. */
export function writesFor(plan: PagePlan, pages: Record<PageName, string>): { query: string, rows: Record<string, unknown>[] }[] {
  const at = (w: WantedCard, id: string) => ({ slug: pages[w.page], id })
  const text = (w: WantedCard, id: string) => ({
    ...at(w, id), descId: `${id.replace('card:', 'desc:')}:1`, content: w.blocks.length ? JSON.stringify(w.blocks) : null,
  })
  const picture = (w: WantedCard, id: string) => ({ ...at(w, id), image: w.image })
  const changed = (what: CardChange) => plan.update.filter(u => u.changes.includes(what))
  return [
    { query: removeCards, rows: plan.remove.map(g => ({ slug: pages[g.page], id: g.id })) },
    { query: createCards, rows: plan.create.map(({ id, wanted: w }) => {
      const { headingLevel, ...create } = w.create
      return { ...at(w, id), props: { ...create, ...(headingLevel && { headingLevel }), title: w.title, order: w.order, sanityKey: w.key } }
    }) },
    { query: setProps, rows: plan.update.map(({ id, wanted: w, changes }) => ({
      ...at(w, id),
      props: { sanityKey: w.key, ...(changes.includes('title') && { title: w.title }), ...(changes.includes('order') && { order: w.order }) },
    })) },
    { query: setText, rows: [...changed('text').map(u => text(u.wanted, u.id)), ...plan.create.map(c => text(c.wanted, c.id))] },
    { query: setPicture, rows: [...changed('picture').map(u => picture(u.wanted, u.id)), ...plan.create.map(c => picture(c.wanted, c.id))] },
  ].filter(w => w.rows.length)
}

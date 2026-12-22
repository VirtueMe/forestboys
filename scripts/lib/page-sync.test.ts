import { describe, expect, it } from 'vitest'
import { comparable, pageDocs, planPages, splitHeading, wantedCards, type Block, type GraphCard, type PageDocs, type WantedCard } from './page-sync.ts'

const block = (text: string, key = 'k', href?: string): Block => ({
  _type: 'block', _key: key, style: 'normal',
  markDefs: href ? [{ _key: 'm', href }] : [],
  children: [{ _type: 'span', text, marks: href ? ['m'] : [] }],
})
const card = (key: string, title: string, text: string) => ({
  _key: key, title, description: [block(text)], image: { asset: { _ref: `image-ab12-10x20-png` } },
})
const docs = (): PageDocs => ({
  home: { _id: 'home', _updatedAt: '', description: 'Tittelen \n', topCards: [card('t1', 'En', 'a'), card('t2', 'To', 'b')], bottomCards: [card('b1', 'Tre', 'c')] },
  about: { _id: 'aboutUs', _updatedAt: '', description: [block(' Bakgrunn.\n\nTeksten.')] },
  partners: [{ _id: 'p2', _updatedAt: '', title: 'B', description: [block('b')] }, { _id: 'p1', _updatedAt: '', title: 'A', description: [block('a')] }],
})
/** The graph as the sync leaves it. */
const inGraph = (wanted: WantedCard[]): GraphCard[] => wanted.map(w => ({
  page: w.page, id: w.importId, sanityKey: w.key, title: w.title, order: w.order, hero: w.image?.id ?? null,
  contents: w.blocks.length ? [JSON.stringify(w.blocks)] : [],
}))

describe('wantedCards', () => {
  it('lays out top cards, the text and bottom cards, then the about text and the partners by id', () => {
    const w = wantedCards(docs())
    expect(w.map(c => [c.importId, c.title])).toEqual([
      ['card:home:1', 'En'], ['card:home:2', 'To'], ['card:home:3', 'Tittelen'], ['card:home:4', 'Tre'],
      ['card:about:1', 'Bakgrunn.'], ['card:about:2', 'A'], ['card:about:3', 'B'],
    ])
    expect(w[0].image?.id).toBe('img:sanity:image-ab12-10x20-png')
    expect(w[2].blocks).toEqual([])
  })
})

describe('splitHeading', () => {
  it('takes a first line followed by a blank one as the title, and no other', () => {
    expect(splitHeading([block(' Bakgrunn.\n\nTeksten.')])).toEqual({ title: 'Bakgrunn.', blocks: [block('Teksten.')] })
    expect(splitHeading([block('Teksten.')]).title).toBe('')
  })
})

describe('comparable', () => {
  it('does not count keys, how the spans are cut or blanks at the ends', () => {
    const cut: Block = { _type: 'block', _key: 'x', children: [{ _type: 'span', text: 'Hei ' }, { _type: 'span', text: 'der ' }] }
    expect(comparable([cut])).toBe(comparable([block('Hei der', 'y')]))
  })
  it('counts the words and where a link leads', () => {
    expect(comparable([block('a')])).not.toBe(comparable([block('b')]))
    expect(comparable([block('a', 'k', '/x')])).not.toBe(comparable([block('a', 'k', '/y')]))
  })
})

describe('planPages', () => {
  const wanted = wantedCards(docs())

  it('writes nothing when the graph already agrees, however its text is cut into sections', () => {
    const graph = inGraph(wanted)
    graph[0].contents = [JSON.stringify([block('a', 'other')]), JSON.stringify([])]
    expect(planPages(wanted, graph)).toEqual({ update: [], create: [], remove: [], own: [] })
  })

  it('writes over an edit made in the admin, naming what differs', () => {
    const graph = inGraph(wanted)
    Object.assign(graph[0], { title: 'Endret', contents: [JSON.stringify([block('z')])], hero: null, order: 9 })
    expect(planPages(wanted, graph).update.map(u => [u.id, u.changes])).toEqual([['card:home:1', ['title', 'text', 'picture', 'order']]])
  })

  it('adopts the imported cards by title, else by place, and only stamps them', () => {
    const graph = inGraph(wanted).map(g => ({ ...g, sanityKey: null }))
    graph[1].title = 'Et annet navn'
    const plan = planPages(wanted, graph)
    expect(plan.update).toHaveLength(7)
    expect(plan.update.find(u => u.id === 'card:home:2')!.changes).toEqual(['title'])
    expect(plan.create).toEqual([])
  })

  it('creates what is new, removes what left Sanity, and leaves the admin\'s own card', () => {
    const graph = inGraph(wanted)
    graph.push({ page: 'home', id: 'card:home:99', sanityKey: null, title: 'Vårt eget', order: 8, hero: null, contents: [] })
    const d = docs()
    d.home.topCards = [card('t1', 'En', 'a'), card('t3', 'Ny', 'n')]
    const plan = planPages(wantedCards(d), graph)
    expect(plan.create.map(c => c.id)).toEqual(['card:home:s-t3'])
    expect(plan.remove.map(g => g.sanityKey)).toEqual(['home:t2'])
    expect(plan.own.map(g => g.id)).toEqual(['card:home:99'])
  })
})

describe('pageDocs', () => {
  it('refuses an answer that lacks a page, rather than taking it as empty', () => {
    expect(() => pageDocs([])).toThrow('without the home page')
  })
})

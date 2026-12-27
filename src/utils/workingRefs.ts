/**
 * The pages a working copy refers to (#545): by permanent id in the copy, by slug in the graph and in a bundle. Pure; the
 * caller says which pages there are (functions/_lib/working-refs.ts reads them).
 *
 * `toIds` is for a save, `toSlugs` for publish. A reference is the end of an edge (`Person:<slug|id>`), a link to a page
 * (`/person/<slug|id>`) or a person mark. What is not a page (a Source, a Rank, an external link) is left as it is.
 */

import type { BundleOp } from '../../functions/_lib/bundle-validate.ts'
import { parseNodeRef } from '../../functions/_lib/entity-ref.ts'
import { linkTargets, rewriteLink } from './linkCheck.ts'
import { KIND_ROUTES } from './slugResolver.ts'

export interface PageRef { label: string; slug: string; id: string }

export interface PageIndex {
  /** The page at this address: the one with that slug now, else the one it was renamed from. */
  at(route: string, slug: string): PageRef | undefined
  byId(id: string): PageRef | undefined
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** `pages` as they are now; `aliases` are old addresses with the id of the page they lead to. */
export function pageIndex(pages: PageRef[], aliases: { route: string; slug: string; id: string }[] = []): PageIndex {
  const byId = new Map(pages.map(p => [p.id, p]))
  const at = new Map<string, PageRef>()
  for (const a of aliases) { const p = byId.get(a.id); if (p) at.set(`${a.route}${a.slug}`, p) }
  for (const p of pages) at.set(`${KIND_ROUTES[p.label]}${p.slug}`, p)   // a live page wins over an old address
  return { at: (route, slug) => at.get(`${route}${slug}`), byId: id => byId.get(id) }
}

export interface Translated<T> {
  value: T
  /** References that name no page, as written. The value holds them unchanged. */
  missing: string[]
}

// A stay's and a rank's note is about one link, named by its id; the others are about the page at the other end.
const notedOnPage = (note: string): boolean => note !== 'stay' && note !== 'rank'

type Look = (route: string, key: string) => { label: string; key: string } | 'keep' | 'missing'

const toId = (ix: PageIndex): Look => (route, slug) => {
  const p = ix.at(route, slug)
  return p ? { label: p.label, key: p.id } : 'missing'
}

// A link that was broken when it was saved still holds its slug: it is kept, not reported. An id of no page is.
const toSlug = (ix: PageIndex): Look => (_route, key) => {
  const p = ix.byId(key)
  if (p) return { label: p.label, key: p.slug }
  return UUID.test(key) ? 'missing' : 'keep'
}

function content(json: string, look: Look, missing: Set<string>): string {
  let out = json
  const seen = new Set<string>()
  // Read from what came in, so a slug that is also another page's id is not translated twice.
  for (const t of linkTargets(json)) {
    const at = `${t.source}\n${t.stored}`
    if (seen.has(at)) continue
    seen.add(at)
    const r = look(t.route, t.slug)
    if (r === 'keep') continue
    if (r === 'missing') { missing.add(t.route + t.slug); continue }
    out = rewriteLink(out, t, { path: t.route + encodeURIComponent(r.key), label: r.label, slug: r.key })
  }
  return out
}

function ref(written: string, look: Look, missing: Set<string>, strict: boolean): string {
  const node = parseNodeRef(written)
  const route = node && KIND_ROUTES[node.kind]
  if (!node || !route) return written
  const r = look(route, node.key)
  // An edge must have both its ends, so an end that is kept as it is counts as missing too.
  if (r === 'keep' || r === 'missing') { if (strict) missing.add(written); return written }
  return `${r.label}:${r.key}`
}

function translate(ops: readonly BundleOp[], look: Look): Translated<BundleOp[]> {
  const missing = new Set<string>()
  const value = ops.flatMap((op): BundleOp[] => {
    switch (op.op) {
      case 'add-edge':        return [{ ...op, from: ref(op.from, look, missing, true), to: ref(op.to, look, missing, true) }]
      case 'remove-edge': {
        // A page that is gone took its links with it: there is nothing left to remove, and the other edits can go.
        const gone = new Set<string>()
        const out = { ...op, from: ref(op.from, look, gone, true), to: ref(op.to, look, gone, true) }
        return gone.size ? [] : [out]
      }
      case 'set-description': return [{ ...op, content: content(op.content, look, missing) }]
      case 'set-note': {
        const target = notedOnPage(op.note) ? ref(op.target, look, missing, true) : op.target
        const owner = op.owner === undefined ? {} : { owner: ref(op.owner, look, missing, true) }
        return [{ ...op, ...owner, target, sections: op.sections.map(s => ({ ...s, content: content(s.content, look, missing) })) }]
      }
      case 'set-crew':        return [{
        ...op,
        transport: ref(op.transport, look, missing, true),
        // Someone whose page is gone has no crew place left to save.
        crew: op.crew.flatMap(c => {
          const gone = new Set<string>()
          const person = ref(c.person, look, gone, true)
          return gone.size ? [] : [{ ...c, person }]
        }),
      }]
      case 'remove-description':
      case 'set-names':
      case 'set-props':
      case 'set-kind':        return [op]
      // An editor saves whole sections and never creates or deletes through a working copy.
      default:                throw new Error(`A working copy does not hold ${op.op}`)
    }
  })
  return { value, missing: [...missing] }
}

/** For a save: slugs become ids. A link that leads nowhere stays as typed; an edge end that does is `missing`. */
export function toIds(ops: readonly BundleOp[], ix: PageIndex): Translated<BundleOp[]> {
  const out = translate(ops, toId(ix))
  // Only edge ends are `missing` on a save (written `Kind:slug`); a broken link may be saved, as it can be today.
  return { value: out.value, missing: out.missing.filter(m => !m.startsWith('/')) }
}

/** For publish: ids become the slugs, and labels, the pages have now. */
export const toSlugs = (ops: readonly BundleOp[], ix: PageIndex): Translated<BundleOp[]> => translate(ops, toSlug(ix))

/** A description's content with its page links by id: what a copy stores, and what is compared, so a rename is not a change. */
export const contentToIds = (json: string, ix: PageIndex): string => content(json, toId(ix), new Set())

/** What `ops` and `contents` refer to, so that only those pages need to be read. */
export function referredKeys(ops: readonly BundleOp[], contents: readonly string[] = []): string[] {
  const out = new Set<string>()
  for (const op of ops) {
    if (op.op === 'add-edge' || op.op === 'remove-edge') {
      for (const end of [op.from, op.to]) { const node = parseNodeRef(end); if (node && KIND_ROUTES[node.kind]) out.add(node.key) }
    }
    if (op.op === 'set-description') for (const t of linkTargets(op.content)) out.add(t.slug)
    if (op.op === 'set-crew') {
      for (const written of [op.transport, ...op.crew.map(c => c.person)]) { const node = parseNodeRef(written); if (node) out.add(node.key) }
    }
    if (op.op === 'set-note') {
      if (notedOnPage(op.note)) { const node = parseNodeRef(op.target); if (node) out.add(node.key) }
      if (op.owner) { const node = parseNodeRef(op.owner); if (node) out.add(node.key) }
      for (const s of op.sections) for (const t of linkTargets(s.content)) out.add(t.slug)
    }
  }
  for (const c of contents) for (const t of linkTargets(c)) out.add(t.slug)
  return [...out]
}

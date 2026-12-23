/**
 * Does a link in a description lead anywhere?
 *
 * Reads the Portable Text of one description and gives every internal link a
 * verdict, using the same rules the page uses when it opens the link
 * (`resolveLinkTarget`) and the same matching as `resolveSlug`. Pure: the
 * caller supplies an index of the slugs that exist, so the admin list (all
 * slugs, once) and the save validator (a few) use the one function.
 *
 * - ok         the page exists, with exactly that slug and kind
 * - fixable    one page is meant, but the stored link names it differently
 *              (spelling, another kind, an old slug that was renamed)
 * - ambiguous  more than one page fits equally well
 * - broken     no page fits
 * - empty      the link has no target
 * - double     the same words carry links to different targets (#554); an editor sees only one of them
 *
 * External and mail links are not checked and do not appear.
 */

import { mapBlocks, walkBlocks } from './blockTree.ts'
import { resolveLinkTarget, type SanityBlock } from './portableText.ts'
import { KIND_ROUTES, matchSlug, slugKey, type SlugHit, type SlugRow } from './slugResolver.ts'

export type Verdict = 'ok' | 'fixable' | 'ambiguous' | 'broken' | 'empty' | 'double'

export interface LinkFinding {
  blockKey:    string
  markKey:     string
  /** A `link` mark (a stored target) or a `person` mark (a stored slug). */
  source:      'link' | 'person'
  /** The words that are the link. */
  text:        string
  /** What is stored: the target as typed, or the person's slug. */
  stored:      string
  verdict:     Verdict
  /** Where it should lead, for `fixable`. */
  suggestion?: SlugHit
  /** The pages that fit equally well, for `ambiguous`. */
  candidates?: SlugHit[]
  /** The stored targets of the words, for `double`, in the order the page reads them; '' is an empty one. */
  targets?:    string[]
  /** The mark of each target, for `double`. */
  markKeys?:   string[]
}

/** What an editor needs of a finding: which link, what is wrong, and what could replace it. */
export type LinkIssue = Pick<LinkFinding, 'source' | 'text' | 'stored' | 'verdict' | 'suggestion' | 'candidates' | 'targets'>

/** The slugs that exist, looked up by the way a link might spell one. */
export interface SlugIndex { rows(slug: string): SlugRow[] }

export function buildIndex(rows: SlugRow[]): SlugIndex {
  const byKey = new Map<string, SlugRow[]>()
  for (const r of rows) {
    const k = slugKey(r.slug)
    if (!k) continue
    const list = byKey.get(k)
    if (list) list.push(r)
    else byKey.set(k, [r])
  }
  return { rows: slug => byKey.get(slugKey(slug)) ?? [] }
}

const ROUTES = new Set(Object.values(KIND_ROUTES))

/** `/person/x` → { route: '/person/', slug: 'x' }; null for a path that is no page of ours. */
function parsePath(href: string): { route: string; slug: string } | null {
  const m = href.match(/^(\/[a-z]+\/)(.+)$/)
  if (!m || !ROUTES.has(m[1])) return null
  try { return { route: m[1], slug: decodeURIComponent(m[2]) } } catch { return { route: m[1], slug: m[2] } }
}

/** Kinds that share a route (Operation and Incident) are one kind of target. */
const sameRoute = (label: string, route: string) => KIND_ROUTES[label] === route

function verdictFor(route: string, slug: string, index: SlugIndex): Pick<LinkFinding, 'verdict' | 'suggestion' | 'candidates'> {
  const rows = index.rows(slug)
  // The kind the link names comes first; a page of another kind is only a suggestion.
  let m = matchSlug(rows.filter(r => sameRoute(r.label, route)), slug)
  if (m.kind === 'none') m = matchSlug(rows, slug)
  if (m.kind === 'ambiguous') return { verdict: 'ambiguous', candidates: m.candidates }
  if (m.kind === 'none') return { verdict: 'broken' }
  const same = sameRoute(m.hit.label, route) && m.hit.slug === slug.trim()
  return same ? { verdict: 'ok' } : { verdict: 'fixable', suggestion: m.hit }
}

function parse(content: unknown): SanityBlock[] {
  if (typeof content === 'string') {
    try { content = JSON.parse(content) } catch { return [] }
  }
  return Array.isArray(content) ? content as SanityBlock[] : []
}

interface Link {
  blockKey: string
  markKey:  string
  source:   'link' | 'person'
  text:     string
  stored:   string
  /** What it points at: a page, nothing (`empty`), or something not ours to check (`null`). */
  target:   { route: string; slug: string } | 'empty' | null
}

/** Every link mark in `content` that some text uses, with what it points at. The walk goes into boxes and tables (#314). */
function* links(content: unknown): Generator<Link> {
  const found: Link[] = []
  walkBlocks(parse(content), block => {
    for (const def of block.markDefs ?? []) {
      const source = def._type === 'link' ? 'link' : def._type === 'person' ? 'person' : null
      if (!source) continue
      const text = (block.children ?? []).filter(c => c.marks?.includes(def._key)).map(c => c.text ?? '').join('')
      if (!text) continue                       // the mark is not used: nothing shows

      const stored = source === 'link' ? (def.href ?? '') : (def.slug ?? '')
      const base: Omit<Link, 'target'> = { blockKey: block._key, markKey: def._key, source, text, stored }
      if (source === 'person') {
        found.push({ ...base, target: stored.trim() ? { route: KIND_ROUTES.Person, slug: stored } : 'empty' })
        continue
      }
      const resolved = resolveLinkTarget(stored)
      if (!resolved) found.push({ ...base, target: 'empty' })
      else found.push({ ...base, target: resolved.kind === 'internal' ? parsePath(resolved.href) : null })
    }
  })
  yield* found
}

/** The words that carry links to different targets, one finding for each set of marks (#554). */
function doubles(content: unknown): LinkFinding[] {
  const out: LinkFinding[] = []
  walkBlocks(parse(content), block => {
    const hrefs = new Map((block.markDefs ?? []).filter(d => d._type === 'link').map(d => [d._key, (d.href ?? '').trim()]))
    const found = new Map<string, LinkFinding>()
    for (const span of block.children ?? []) {
      const marks = (span.marks ?? []).filter(m => hrefs.has(m))
      const targets = marks.map(m => hrefs.get(m)!)
      if (!span.text || new Set(targets).size < 2) continue
      const id = marks.join('|')
      const have = found.get(id)
      if (have) have.text += span.text
      else found.set(id, { blockKey: block._key, markKey: marks[0], source: 'link', text: span.text, stored: targets.join(' | '), verdict: 'double', targets, markKeys: marks })
    }
    out.push(...found.values())
  })
  return out
}

/** The slugs a caller has to look up before `checkLinks` can judge `content`. */
export function linkSlugs(content: unknown): string[] {
  const out: string[] = []
  for (const l of links(content)) if (l.target && l.target !== 'empty') out.push(l.target.slug)
  return out
}

/** Every link in `content` that names a page of ours: how it is stored, and the page it names (as typed, not looked up). */
export function linkTargets(content: unknown): { source: 'link' | 'person'; stored: string; route: string; slug: string }[] {
  const out: { source: 'link' | 'person'; stored: string; route: string; slug: string }[] = []
  for (const l of links(content)) if (l.target && l.target !== 'empty') out.push({ source: l.source, stored: l.stored, route: l.target.route, slug: l.target.slug })
  return out
}

/**
 * Every internal link and person link in `content` (Portable Text, or its JSON string) with a verdict. Words with two
 * links are reported once, as `double`: a single link's `empty` or suggested fix would mislead there.
 */
export function checkLinks(content: unknown, index: SlugIndex): LinkFinding[] {
  const twice = doubles(content)
  const doubled = new Set<string>()
  walkBlocks(parse(content), block => {
    for (const d of twice.filter(d => d.blockKey === block._key)) {
      for (const span of block.children ?? []) {
        if (span.marks?.includes(d.markKey)) for (const m of span.marks) doubled.add(`${block._key}|${m}`)
      }
    }
  })
  const out: LinkFinding[] = []
  for (const { target, ...l } of links(content)) {
    if (target === null) continue
    const found: LinkFinding = target === 'empty' ? { ...l, verdict: 'empty' } : { ...l, ...verdictFor(target.route, target.slug, index) }
    if (doubled.has(`${l.blockKey}|${l.markKey}`) && (found.verdict === 'empty' || found.verdict === 'fixable')) continue
    out.push(found)
  }
  return [...out, ...twice]
}

/** The findings that need a person's attention. */
export const problems = (findings: LinkFinding[]) => findings.filter(f => f.verdict !== 'ok')

/** The link to take away: its mark and address, and the marks the words were reported with (`double`). */
export interface LinkOnWords { blockKey: string; markKey: string; target: string; markKeys: readonly string[] }

/**
 * `content` without one link on the words that carry all of `markKeys` (#557). Other words that have the link keep it;
 * its definition goes when no words use it. Content that is not JSON, or where the mark no longer has the address
 * `target`, is returned as it is.
 */
export function removeLink(content: string, { blockKey, markKey, target, markKeys }: LinkOnWords): string {
  let blocks: unknown
  try { blocks = JSON.parse(content) } catch { return content }
  if (!Array.isArray(blocks)) return content
  const rewritten = mapBlocks(blocks, block => {
    const def = block._key === blockKey ? (block.markDefs ?? []).find(d => d._key === markKey && d._type === 'link') : undefined
    if (!def || (def.href ?? '').trim() !== target) return block
    let changed = false
    const children = (block.children ?? []).map(c => {
      if (!c.marks?.includes(markKey) || !markKeys.every(k => c.marks!.includes(k))) return c
      changed = true
      return { ...c, marks: c.marks.filter(m => m !== markKey) }
    })
    if (!changed) return block
    const used = children.some(c => c.marks?.includes(markKey))
    return { ...block, markDefs: used ? block.markDefs : block.markDefs!.filter(d => d._key !== markKey), children }
  })
  return rewritten === blocks ? content : JSON.stringify(rewritten)
}

/**
 * `content` with the link that stored `from.stored` pointed at `to` instead.
 * A plain link gets the page's path as its target. A person mark whose page is
 * another kind of page becomes a plain link; one that is a person stays a
 * person mark with the right slug. A link in a box or a table cell is found too (#314). Content that is not JSON,
 * or that holds no such link, is returned as it is.
 */
export function rewriteLink(content: string, from: Pick<LinkIssue, 'source' | 'stored'>, to: SlugHit): string {
  let blocks: unknown
  try { blocks = JSON.parse(content) } catch { return content }
  if (!Array.isArray(blocks)) return content
  // Every block, in a box or a cell too; a block with nothing to change stays the same object, so the whole content can too.
  const rewritten = mapBlocks(blocks, block => {
    let changed = false
    const markDefs = (block.markDefs ?? []).map(def => {
      if (from.source === 'link' && def._type === 'link' && (def.href ?? '').trim() === from.stored.trim()) {
        changed = true
        return { ...def, href: to.path }
      }
      if (from.source === 'person' && def._type === 'person' && def.slug === from.stored) {
        changed = true
        return to.label === 'Person' ? { ...def, slug: to.slug } : { _key: def._key, _type: 'link', href: to.path }
      }
      return def
    })
    return changed ? { ...block, markDefs } : block
  })
  return rewritten === blocks ? content : JSON.stringify(rewritten)
}

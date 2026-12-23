/**
 * The admin text search (#555): does a text hold what was typed, and which sentence shows it.
 *
 * Dots, spaces and hyphens between the parts of a term do not count, so `Avd.D`, `Avd D`, `Avd. D` and `AvdD`
 * find the same. Capitals do not count either. A match starts at the start of a word: «Linge» is not in «utviklingen».
 * The match is made on plain text, so formatting cannot split a word.
 */

const SEPARATORS = /[\s.\-–]+/u
const BETWEEN = '[\\s.\\-–]*'
const SNIPPET_SIDE = 80

export interface Snippet { before: string; match: string; after: string }

const escape = (s: string) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')

/** Null when the term has nothing to search for. */
export function termPattern(term: string): RegExp | null {
  const parts = term
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')   // «AvdD» is «Avd D»
    .split(SEPARATORS)
    .filter(Boolean)
  if (!parts.length) return null
  // A last part of one letter is a whole word: «Avd D» is not «avd den».
  const end = parts.length > 1 && parts[parts.length - 1].length === 1 ? '(?![\\p{L}\\p{N}])' : ''
  const start = /^[\p{L}\p{N}]/u.test(parts[0]) ? '(?<![\\p{L}\\p{N}])' : ''
  return new RegExp(start + parts.map(escape).join(BETWEEN) + end, 'iu')
}

/** The first match with the text around it, cut at whole words and on one line. */
export function snippetOf(text: string, pattern: RegExp): Snippet | null {
  const hit = pattern.exec(text)
  if (!hit) return null
  const from = hit.index
  const to = from + hit[0].length
  let before = text.slice(Math.max(0, from - SNIPPET_SIDE), from)
  let after = text.slice(to, to + SNIPPET_SIDE)
  if (from > SNIPPET_SIDE) before = '…' + before.replace(/^\S*\s/u, '')
  if (to + SNIPPET_SIDE < text.length) after = after.replace(/\s\S*$/u, '') + '…'
  const oneLine = (s: string) => s.replace(/\s+/gu, ' ')
  return { before: oneLine(before), match: oneLine(hit[0]), after: oneLine(after) }
}

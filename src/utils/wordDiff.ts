/** Two texts compared word by word, for the history of a page (#520). */

export interface DiffPart { kind: 'same' | 'added' | 'removed'; text: string }

/** Above this many word pairs the texts are shown as one taken away and one put in: the table would not fit in memory. */
const MAX_CELLS = 4_000_000

export function wordDiff(before: string, after: string): DiffPart[] {
  // Words and the space between them, so the text reads as it was when put together again.
  const a = before.split(/(\s+)/).filter(Boolean)
  const b = after.split(/(\s+)/).filter(Boolean)
  const parts: DiffPart[] = []
  const push = (kind: DiffPart['kind'], text: string) => {
    const last = parts.at(-1)
    if (last?.kind === kind) last.text += text
    else if (text) parts.push({ kind, text })
  }
  if (a.length * b.length > MAX_CELLS) {
    push('removed', before)
    push('added', after)
    return parts
  }

  // The longest run of words the two have in common, filled from the end.
  const width = b.length + 1
  const common = new Uint32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i * width + j] = a[i] === b[j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1])
    }
  }
  let i = 0, j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { push('same', a[i]); i++; j++ }
    else if (common[(i + 1) * width + j] >= common[i * width + j + 1]) push('removed', a[i++])
    else push('added', b[j++])
  }
  while (i < a.length) push('removed', a[i++])
  while (j < b.length) push('added', b[j++])
  return parts
}

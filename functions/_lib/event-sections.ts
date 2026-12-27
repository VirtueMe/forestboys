/** Description sections for an Operation or Incident (PATCH /api/admin/event/:slug/sections): validating the payload. */

export interface CitationInput { inline: boolean; sourceId: string }

export interface SectionInput {
  order:          number
  content:        string
  citations?:     CitationInput[]
  sourcedFromId?: string | null
}

export interface CleanSection {
  order:         number
  content:       string
  citations:     CitationInput[]
  sourcedFromId: string | null
}

/** The validated sections, or the message for a 400. */
export function validateSections(input: unknown): { sections: CleanSection[] } | { error: string } {
  if (!Array.isArray(input)) return { error: 'sections must be an array' }
  const seen = new Set<number>()
  const out: CleanSection[] = []
  for (const s of input as SectionInput[]) {
    if (!s || typeof s !== 'object') return { error: 'Bad section' }
    if (!Number.isInteger(s.order) || s.order < 1) return { error: `Bad section order: ${s.order}` }
    if (seen.has(s.order)) return { error: `Section order twice: ${s.order}` }
    seen.add(s.order)
    if (typeof s.content !== 'string') return { error: 'Bad section content' }
    try { JSON.parse(s.content) } catch { return { error: 'section content must be JSON' } }
    if (s.citations !== undefined) {
      if (!Array.isArray(s.citations)) return { error: 'Bad citations type' }
      for (const c of s.citations) {
        if (typeof c.sourceId !== 'string' || !c.sourceId) return { error: 'Bad citation sourceId' }
        if (typeof c.inline   !== 'boolean')               return { error: 'Bad citation inline' }
      }
    }
    if (s.sourcedFromId !== undefined && s.sourcedFromId !== null && typeof s.sourcedFromId !== 'string') {
      return { error: 'Bad sourcedFromId' }
    }
    out.push({
      order:         s.order,
      content:       s.content,
      citations:     s.citations ?? [],
      sourcedFromId: typeof s.sourcedFromId === 'string' ? s.sourcedFromId : null,
    })
  }
  return { sections: out.sort((a, b) => a.order - b.order) }
}

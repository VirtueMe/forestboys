/**
 * The saved, unpublished edits of the entity on the page (#539, #540): the version the page has seen, and the calls that
 * carry it. Every save sends it, so a save made from an older copy is refused and not written over someone else's.
 */
import { reactive } from 'vue'
import { authFetch } from '@/composables/useAuth.ts'
import type { Section } from '@/components/SectionsEditor.vue'
import type { KnownRank } from '@/components/person/types.ts'
import type { Change, LinkChange, NoteChange, RelationList } from '@/utils/relationChanges.ts'
import type { Editor, WorkingKind } from '@/utils/workingCopy.ts'
import type { CleanName } from '../../functions/_lib/name-types.ts'

/** What `GET /api/admin/<kind>/:slug/working` answers. */
export interface WorkingView {
  etag:     string | null
  pending:  boolean
  /** Never published: nothing to discard to. */
  stub?:    boolean
  editors:  Editor[]
  props:    Record<string, { from: unknown; to: unknown }>
  /** The whole description as it would be published; null when the copy does not touch it. */
  sections: Section[] | null
  links:    LinkChange[]
  notes:    NoteChange<Section>[]
  /** The rank the person would be known by; null when the copy does not touch it. */
  knownRank: KnownRank | null
  changes:  Change[]
  /** The slugs of an ordered list the copy changes, in the order publishing would leave. */
  order?:   Partial<Record<RelationList, string[]>>
  /** A station's other names as they would be; null when the copy does not touch them. */
  names?:   CleanName[] | null
  /** The crew of the transports whose list the copy changes, by the transport's slug. */
  crew?:    Record<string, { id: string; personSlug: string; personName: string; role: string | null }[]> | null
}

export type Send = typeof authFetch

/** `moved`: someone else has saved, so the page has to be read again. */
export interface Refused { error: string; moved: boolean }

/** The address the page would get by publishing; null when the copy does not rename it. */
const newSlugOf = (v: WorkingView): string | null => {
  const to = v.props.slug?.to
  return typeof to === 'string' ? to : null
}

/** As the server reads it (functions/_lib/working-request.ts). */
const PAGE_HEADER = { person: 'X-Working-Person', unit: 'X-Working-Unit', location: 'X-Working-Location', station: 'X-Working-Station', event: 'X-Working-Operation', transport: 'X-Working-Transport', equipment: 'X-Working-EquipmentType', organization: 'X-Working-Organization', outline: 'X-Working-Outline' }

export function useWorkingCopy(kind: WorkingKind) {
  const state = reactive({ slug: '', etag: null as string | null, pending: false, stub: false, editors: [] as Editor[], changes: [] as Change[], newSlug: null as string | null, view: null as WorkingView | null })
  const base = (slug: string) => `/api/admin/${kind}/${encodeURIComponent(slug)}`

  function reset() {
    Object.assign(state, { slug: '', etag: null, pending: false, stub: false, editors: [], changes: [], newSlug: null, view: null })
  }

  async function read(slug: string): Promise<WorkingView> {
    const res = await authFetch(`${base(slug)}/working`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json() as WorkingView
  }

  const take = (slug: string, v: WorkingView) =>
    Object.assign(state, { slug, etag: v.etag, pending: v.pending, stub: !!v.stub, editors: v.editors, changes: v.changes ?? [], newSlug: newSlugOf(v), view: v })

  async function load(slug: string): Promise<WorkingView> {
    state.slug = slug
    const view = await read(slug)
    // The page may have moved on while this was asked.
    if (state.slug === slug) take(slug, view)
    return view
  }

  const call = (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers ?? {})
    if (state.etag) headers.set('X-Working-Etag', state.etag)
    // Says the save is this page's: the note endpoints are used from other pages too.
    headers.set(PAGE_HEADER[kind], state.slug)
    return authFetch(url, { ...init, headers })
  }

  /** A save: `authFetch` with the version, which follows the answer. */
  const send: Send = async (input, init = {}) => {
    const slug = state.slug
    const res = await call(input as string, init)
    const body = await res.clone().json().catch(() => ({})) as { etag?: string | null; code?: string }
    // Only an answer that names a version moves it: a question (what a rename would change) says nothing about the copy.
    // After a conflict the next save is made on the newer copy: the editor has been told.
    if (body.etag !== undefined && (res.ok || body.code === 'conflict') && state.slug === slug) {
      state.etag = body.etag ?? null
      const view = await read(slug).catch(() => null)
      if (view && state.slug === slug) Object.assign(state, { pending: view.pending, editors: view.editors, changes: view.changes ?? [], newSlug: newSlugOf(view), view })
    }
    return res
  }

  /** Publish, discard and undo act on the whole of what is on the page, so a refusal says to look again first. */
  async function refusal(res: Response, slug: string): Promise<Refused | { etag?: string | null; slug?: string }> {
    const body = await res.json().catch(() => ({})) as {
      etag?: string | null; error?: string; slug?: string; code?: string; publishing?: boolean; editors?: Editor[]
    }
    // The page may have moved on while this was asked: the version is the other page's by then.
    if (body.etag !== undefined && state.slug === slug) state.etag = body.etag
    if (res.ok) return body
    const moved = body.code === 'conflict'
    const error = moved && !body.publishing
      ? `${body.editors?.at(-1)?.name ?? 'Noen andre'} har lagret i mellomtiden. Siden viser nå det nyeste: se gjennom endringene og prøv igjen.`
      : body.error ?? `HTTP ${res.status}`
    // Another page's refusal says nothing about the one now open.
    return { error: state.slug === slug ? error : '', moved }
  }

  /** Undo one change. */
  async function undo(key: string): Promise<Refused | null> {
    const slug = state.slug
    const out = await refusal(await call(`${base(slug)}/working?change=${encodeURIComponent(key)}`, { method: 'DELETE' }), slug)
    return 'error' in out ? out : null
  }

  /** Publish or discard. Returns why it was refused, else the slug the page has now. */
  async function finish(action: 'publish' | 'discard'): Promise<Refused | { slug: string }> {
    const slug = state.slug
    const res = action === 'publish'
      ? await call(`${base(slug)}/publish`, { method: 'POST' })
      : await call(`${base(slug)}/working`, { method: 'DELETE' })
    const out = await refusal(res, slug)
    return 'error' in out ? out : { slug: out.slug ?? slug }
  }

  return { state, reset, load, send, finish, undo }
}

export type WorkingCopyHandle = ReturnType<typeof useWorkingCopy>

/**
 * Transport kind (#458) — `aircraft` or `vessel`. A crew `Role` lists the kinds
 * it fits (`Role.kinds`); a `Transport` has one `kind`. No kind on either side
 * means no restriction, so data that has not been classified yet is not
 * blocked. Shared by the server (crew saves) and the editors.
 */

export const TRANSPORT_KINDS = ['aircraft', 'vessel'] as const
export type TransportKind = typeof TRANSPORT_KINDS[number]

export const TRANSPORT_KIND_LABEL: Record<TransportKind, string> = {
  aircraft: 'Fly',
  vessel:   'Fartøy',
}

export function isTransportKind(v: unknown): v is TransportKind {
  return typeof v === 'string' && (TRANSPORT_KINDS as readonly string[]).includes(v)
}

/** `kind` of a Transport from a request body: absent/empty clears it. */
export function parseKind(v: unknown): { kind: TransportKind | null } | { error: string } {
  if (v === null || v === undefined || v === '') return { kind: null }
  if (!isTransportKind(v)) return { error: `Ukjent type fremkomstmiddel: ${JSON.stringify(v)}` }
  return { kind: v }
}

/** `kinds` of a Role from a request body: a deduplicated list; empty means any. */
export function parseKinds(v: unknown): { list: TransportKind[] } | { error: string } {
  if (v === null || v === undefined) return { list: [] }
  if (!Array.isArray(v)) return { error: 'kinds må være en liste' }
  const list: TransportKind[] = []
  for (const k of v) {
    if (!isTransportKind(k)) return { error: `Ukjent type fremkomstmiddel: ${JSON.stringify(k)}` }
    if (!list.includes(k)) list.push(k)
  }
  return { list }
}

/** Whether a role (with its `kinds`) may be set on a transport of `kind`. */
export function roleFits(roleKinds: readonly string[] | null | undefined, kind: string | null | undefined): boolean {
  if (!kind || !roleKinds?.length) return true
  return roleKinds.includes(kind)
}

// ── Guess from the free-text `Transport.type` (one-shot migration) ──────────

// A carrier is a ship even though the word «aircraft» is in it.
const CARRIER  = /carrier|hangarskip/i
const AIRCRAFT = /bomber|aircraft|airplane|plane\b|flying boat|fly\b|jagerfly|fighter|reconnaissance|fixed wing|multi.?engine|\bB-\d+|stirling|halifax|lancaster|dakota|catalina|liberator|fortress|mosquito/i
const VESSEL   = /boat|båt|boot|ship|skip|destroyer|submarine|cruis?er|cruicer|corvette|trawler|tanker|\btug\b|minesweeper|fiskef|fiskes|dampskip|damper|launcher|vessel|chaser|frigate|slagskip|skøyte|fartøy|fregatt|slupp|hvalfang|kutter|snekke|\bdory\b|subm|subam/i

/**
 * What a type text most likely is, or null when it is unclear (e.g. «Transport/Passenger»
 * could be either). A guess for the migration; editors correct it on the transport.
 */
export function inferKind(type: string | null | undefined): TransportKind | null {
  const t = (type ?? '').trim()
  if (!t) return null
  if (CARRIER.test(t)) return 'vessel'
  if (AIRCRAFT.test(t)) return 'aircraft'
  if (VESSEL.test(t)) return 'vessel'
  return null
}

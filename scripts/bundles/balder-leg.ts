/**
 * The Balder air transports, leg 1 (Bromma → Leuchars), as one review bundle (#467, #469, #471).
 *
 *   npx tsx scripts/bundles/balder-leg.ts --file=<the passenger spreadsheet> [--date=1944-04-19] \
 *       [--site=https://forestboys.pages.dev] [--out=data/balder/leg-1] [--matches=<file>] [--production] [--write]
 *
 * Every departure day of the spreadsheet, or the one of --date. One bundle, so that an aircraft and the parent
 * operations are made once. The days with an event made by hand (HAND_MADE) get the passengers added to it.
 *
 * A dry run unless --write: it reads the spreadsheet and the graph, says what would be created, changed and
 * reused, and what failed a check, and writes nothing. --write writes the bundle to a file; `send-bundles`
 * sends it, and nothing enters the graph without an accept. The graph is only read.
 *
 * Passengers somebody has confirmed to be a registered person (balder-matches.ts) are linked; the answers are read
 * from the private PROPOSALS bucket, or from --matches=<file>. No person is created.
 *
 * The spreadsheet holds personal data and is never committed, nor is a bundle made from it (`data/` is
 * gitignored). The entities in the bundle are in the order to accept them.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import neo4j from 'neo4j-driver'
import { refOf, sourceRefText, validatePackage, type BundlePackage } from '../../functions/_lib/bundle-package.ts'
import { buildBundleBody } from '../../functions/_lib/bundle-from-package.ts'
import { validateBundle } from '../../functions/_lib/bundle-validate.ts'
import { diffPackage, type Match } from '../../functions/_lib/snapshot-diff.ts'
import {
  FLEET_SHEET, HAND_MADE, LEG_SLUG, LOG_SHEET, PASSENGER_SHEET, REQUIRED, ROOT_SLUG,
  dayRef, daySlug, departureDates, legSnapshots, longDate, matchTransports, readAircraft, readDay,
  type Aircraft, type GraphState, type KnownTransport,
} from '../lib/balder.ts'
import { confirmed, parseDecisions } from '../lib/balder-match.ts'
import { matchStore } from '../lib/balder-store.ts'
import { loadEnv, WRITE } from '../lib/env.ts'
import { findNode, readEntity } from '../lib/package-graph.ts'
import { neo4jDriver } from '../lib/person-sync.ts'
import { readSheet } from '../lib/xlsx.ts'

loadEnv()

const arg = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const stop = (message: string): never => { console.error(message); process.exit(1) }

const file = arg('file'), date = arg('date')
if (!file || (date && !/^\d{4}-\d{2}-\d{2}$/.test(date))) { console.error('--file=<the passenger spreadsheet> is required, and --date is YYYY-MM-DD'); process.exit(2) }
const site = (arg('site') ?? 'https://forestboys.pages.dev').replace(/\/$/, '')

const workbook = readFileSync(resolve(file))
const sheet = readSheet(workbook, PASSENGER_SHEET), log = readSheet(workbook, LOG_SHEET)
const days = (date ? [date] : departureDates(sheet)).map(d => readDay(sheet, log, d))

for (const day of days) {
  console.log(`\nBalder ${day.date}: ${day.passengers.length} passengers; ${day.flights.map(f => `tour ${f.tour} (${f.reg})`).join(', ') || 'no flight in the log'}`)
  if (day.problems.length) console.log(`  failed checks (${day.problems.length}):\n${day.problems.map(p => `    ${p}`).join('\n')}`)
}
const passengers = days.flatMap(d => d.passengers)
console.log(`\n${days.length} days, ${passengers.length} passengers`)
const empty = days.filter(d => !d.passengers.length || !d.flights.length).map(d => d.date)
if (!days.length || empty.length) stop(`Nothing to make a bundle of: ${empty.join(', ') || 'no departure day'}`)

const fleet = readSheet(workbook, FLEET_SHEET)
const aircraft: Aircraft[] = [...new Set(days.flatMap(d => d.flights.map(f => f.reg)))]
  .map(reg => readAircraft(fleet, reg) ?? stop(`${reg} is not in the sheet «${FLEET_SHEET}»`))

const store = await matchStore(arg('matches'))
const held = await store.read()
// A mistyped path would read as «nobody is confirmed», and the bundle would take the links out again.
if (arg('matches') && !held) stop(`there is no ${store.where}`)
const yes = confirmed(parseDecisions(held?.text ?? null))

const driver  = neo4jDriver()
const session = driver.session({ defaultAccessMode: neo4j.session.READ })
const what = date ? `Balder ${date}` : 'Balder etappe 1'
const matches = new Map<string, Match>()
const reused: string[] = []
let pkg: BundlePackage
let diff

try {
  for (const ref of REQUIRED) {
    const [kind, key] = ref.split(':')
    if (!await readEntity(session, kind, key)) stop(`${ref} is not in the graph: the day cannot be linked to it`)
    reused.push(ref)
  }

  const all = await session.run('MATCH (t:Transport) RETURN t.slug AS slug, t.canonicalName AS canonicalName, t.regser AS regser')
  const known = all.records.map(r => r.toObject() as KnownTransport)
  const transports = new Map<string, string | null>()
  for (const a of aircraft) {
    const found = matchTransports(a, known)
    if (found.length > 1) stop(`${a.reg} matches several transports: ${found.join(', ')}`)
    transports.set(a.reg, found[0] ?? null)
    if (found[0]) reused.push(`Transport:${found[0]}`)
  }

  const root = await findNode(session, 'Operation', ROOT_SLUG, sourceRefText({ site, path: `/events/${ROOT_SLUG}` }))
  const leg  = await findNode(session, 'Operation', LEG_SLUG,  sourceRefText({ site, path: `/events/${LEG_SLUG}` }))
  // Everything in the way is collected, so one run says it all.
  const blocked: string[] = []
  // A slug alone is no proof that a node is ours: «balder» may be something else.
  const check = (slug: string, found: Awaited<ReturnType<typeof findNode>>, handMade = false) => {
    if (found && !found.linked && !handMade) blocked.push(`Operation:${slug} exists, but was not made by this import: look at it before going on`)
    // The bundle names its entities by slug, so a renamed one would be missed.
    if (found && found.key !== slug) blocked.push(`Operation:${slug} has been renamed to ${found.key}: the script does not follow a rename`)
  }
  check(ROOT_SLUG, root)
  check(LEG_SLUG, leg)

  const existing = new Map<string, string | null>()
  for (const { date } of days) {
    const slug = daySlug(date), own = dayRef(site, date), others = HAND_MADE.get(date)
    const there = await findNode(session, 'Operation', slug, own)
    check(slug, there, !!others)
    // Making it now would be making it a second time under the hand-made one's name.
    if (others && !there) blocked.push(`Operation:${slug} was made by hand and is not in the graph: renamed or removed?`)
    // A trip on this day that someone else made would be doubled. «East …» flew the other way.
    const found = await session.run(
      `MATCH (e) WHERE (e:Operation OR e:Incident OR e:Event) AND toString(e.date) = $date
         AND toLower(coalesce(e.codeName, e.canonicalName, e.title, e.slug)) CONTAINS 'balder'
         AND NOT toLower(coalesce(e.codeName, e.canonicalName, e.title, e.slug)) STARTS WITH 'east'
         AND coalesce(e.importedFrom, '') <> $own AND NOT e.slug IN $known
       RETURN e.slug AS slug`,
      { date, own, known: others ? [slug, ...others] : [] },
    )
    const doubled = found.records.map(r => r.get('slug') as string)
    if (doubled.length) blocked.push(`a Balder event already exists on ${date}: ${doubled.join(', ')}. No second one is made.`)
    if (!there) continue
    existing.set(date, there.live.descriptions.find(d => d.order === 1)?.content ?? null)
    if (!others) continue
    const used = new Set(days.find(d => d.date === date)!.flights.map(f => `Transport:${transports.get(f.reg)}`))
    const kept = there.live.edges.filter(e => e.type === 'USED' && !used.has(e.to)).map(e => e.to)
    console.log(`  reusing ${slug}${kept.length ? `; it keeps ${kept.join(', ')} (remove a placeholder by hand)` : ''}${others.length ? `; ${others.join(', ')} is left alone` : ''}`)
  }
  if (blocked.length) stop(`\n${blocked.join('\n')}`)

  const wanted = passengers.filter(p => yes.has(p.nr))
  const found = await session.run('MATCH (p:Person) WHERE p.slug IN $slugs RETURN p.slug AS slug', { slugs: wanted.map(p => yes.get(p.nr)) })
  const registered = new Set(found.records.map(r => r.get('slug') as string))
  const persons = new Map(wanted.filter(p => registered.has(yes.get(p.nr)!)).map(p => [p.nr, yes.get(p.nr)!]))
  const gone = wanted.filter(p => !persons.has(p.nr)).map(p => p.nr)
  // A renamed or removed person must not be made again by the bundle, nor silently lose the link.
  if (gone.length) stop(`confirmed, but the person is not in the graph (renamed?): Balder nr. ${gone.join(', ')}. Answer again with balder-matches.ts.`)
  console.log(`  confirmed persons among the passengers: ${persons.size} (${store.where})`)

  const graph: GraphState = {
    persons,
    rootExists: !!root,
    legExists:  !!leg,
    days: existing,
    transports,
  }
  pkg = { schemaVersion: 1, origin: { site, madeAt: new Date().toISOString(), filter: what }, entities: legSnapshots(days, aircraft, graph, site) }
  const problems = validatePackage(pkg)
  if (problems.length) stop(`the package cannot be used:\n  ${problems.join('\n  ')}`)

  for (const s of pkg.entities) {
    const found = await findNode(session, s.kind, s.key, sourceRefText(s.source))
    // A person is found by the slug somebody confirmed, so there is nothing for the admin to confirm about it.
    matches.set(refOf(s), found ? { live: found.live, linked: s.kind === 'Person' || found.linked } : { live: null, linked: false })
  }
  diff = await diffPackage(pkg, s => matches.get(refOf(s))!)
} finally {
  await session.close()
  await driver.close()
}

console.log(`  reused: ${reused.join(', ')}`)
for (const e of diff.entities) {
  console.log(`  ${e.entityId}: ${e.ops.map(o =>
    o.op === 'create-entity' ? `create (${o.edges.length} links)`
    : o.op === 'set-props' ? `set ${Object.keys(o.props).join(', ')}`
    : o.op === 'set-description' ? `description ${o.order}`
    : `${o.op} ${o.type} ${o.to}`).join('; ')}`)
}
if (diff.unchanged.length) console.log(`  already up to date: ${diff.unchanged.join(', ')}`)

const now  = new Date().toISOString()
const body = buildBundleBody(pkg, diff, now)
if (!body) { console.log('\nNothing to do: the graph holds what the spreadsheet has.'); process.exit(0) }
body.summary = `Balder ${date ? longDate(date) : `etappe 1: ${days.length} avreisedager`}: ${passengers.length} passasjerer. Godkjenn i rekkefølgen ovenfra.`
const checked = validateBundle(body)
if (typeof checked === 'string') stop(`ingest would refuse the bundle: ${checked}`)

const dir = resolve(arg('out') ?? `data/balder/${date ?? 'leg-1'}`)
const out = join(dir, `${body.bundleId.replace(/:/g, '_')}.json`)
if (!WRITE) {
  console.log(`\n(dry run — pass --write to write ${out})`)
} else {
  mkdirSync(dir, { recursive: true })
  writeFileSync(out, `${JSON.stringify(body, null, 2)}\n`)
  console.log(`\nwritten: ${out}\nSend it with scripts/bundles/send-bundles.ts --dir=${dir} --url=<site>/api/proposals/ingest`)
}

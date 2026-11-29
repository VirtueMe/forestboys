/**
 * One day of the Balder air transports, leg 1 (Bromma → Leuchars), as a review bundle (#467, #469).
 *
 *   npx tsx scripts/bundles/balder-day.ts --file=<the passenger spreadsheet> --date=1944-04-19 \
 *       [--site=https://forestboys.pages.dev] [--out=data/balder/<date>] [--matches=<file>] [--production] [--write]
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
  FLEET_SHEET, LEG_SLUG, LOG_SHEET, PASSENGER_SHEET, REQUIRED, ROOT_SLUG,
  dayRef, daySlug, daySnapshots, longDate, matchTransports, readAircraft, readDay,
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
if (!file || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) { console.error('--file=<the passenger spreadsheet> and --date=YYYY-MM-DD are required'); process.exit(2) }
const site = (arg('site') ?? 'https://forestboys.pages.dev').replace(/\/$/, '')

const workbook = readFileSync(resolve(file))
const day = readDay(readSheet(workbook, PASSENGER_SHEET), readSheet(workbook, LOG_SHEET), date)

console.log(`\nBalder ${date}: ${day.passengers.length} passengers; ${day.flights.map(f => `tour ${f.tour} (${f.reg})`).join(', ') || 'no flight in the log'}`)
if (day.problems.length) console.log(`  failed checks (${day.problems.length}):\n${day.problems.map(p => `    ${p}`).join('\n')}`)
if (!day.passengers.length || !day.flights.length) stop('\nNothing to make a bundle of.')

const fleet = readSheet(workbook, FLEET_SHEET)
const aircraft: Aircraft[] = [...new Set(day.flights.map(f => f.reg))]
  .map(reg => readAircraft(fleet, reg) ?? stop(`${reg} is not in the sheet «${FLEET_SHEET}»`))

const store = await matchStore(arg('matches'))
const held = await store.read()
// A mistyped path would read as «nobody is confirmed», and the bundle would take the links out again.
if (arg('matches') && !held) stop(`there is no ${store.where}`)
const yes = confirmed(parseDecisions(held?.text ?? null))

const driver  = neo4jDriver()
const session = driver.session({ defaultAccessMode: neo4j.session.READ })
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

  // A trip on this day that someone else made would be doubled: stop and let a person look. «East …» flew the other way.
  const own = dayRef(site, date)
  const others = await session.run(
    `MATCH (e) WHERE (e:Operation OR e:Incident OR e:Event) AND toString(e.date) = $date
       AND toLower(coalesce(e.codeName, e.canonicalName, e.title, e.slug)) CONTAINS 'balder'
       AND NOT toLower(coalesce(e.codeName, e.canonicalName, e.title, e.slug)) STARTS WITH 'east'
       AND coalesce(e.importedFrom, '') <> $own
     RETURN e.slug AS slug`,
    { date, own },
  )
  const doubled = others.records.map(r => r.get('slug') as string)
  if (doubled.length) stop(`a Balder event already exists on ${date}: ${doubled.join(', ')}. No second one is made.`)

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
  const there = await findNode(session, 'Operation', daySlug(date), own)
  // A slug alone is no proof that a node is ours: «balder» may be something else.
  for (const [slug, found] of [[ROOT_SLUG, root], [LEG_SLUG, leg], [daySlug(date), there]] as const) {
    if (found && !found.linked) stop(`Operation:${slug} exists, but was not made by this import: look at it before going on`)
    // The bundle names its entities by slug, so a renamed one would be missed.
    if (found && found.key !== slug) stop(`Operation:${slug} has been renamed to ${found.key}: the script does not follow a rename`)
  }

  const wanted = day.passengers.filter(p => yes.has(p.nr))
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
    dayExists:  !!there,
    dayDescription: there?.live.descriptions.find(d => d.order === 1)?.content ?? null,
    transports,
  }
  pkg = { schemaVersion: 1, origin: { site, madeAt: new Date().toISOString(), filter: `Balder ${date}` }, entities: daySnapshots(day, aircraft, graph, site) }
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
if (!body) { console.log('\nNothing to do: the graph holds the day as the spreadsheet has it.'); process.exit(0) }
body.summary = `Balder ${longDate(date)}: ${day.passengers.length} passasjerer. Godkjenn i rekkefølgen ovenfra.`
const checked = validateBundle(body)
if (typeof checked === 'string') stop(`ingest would refuse the bundle: ${checked}`)

const dir = resolve(arg('out') ?? `data/balder/${date}`)
const out = join(dir, `${body.bundleId.replace(/:/g, '_')}.json`)
if (!WRITE) {
  console.log(`\n(dry run — pass --write to write ${out})`)
} else {
  mkdirSync(dir, { recursive: true })
  writeFileSync(out, `${JSON.stringify(body, null, 2)}\n`)
  console.log(`\nwritten: ${out}\nSend it with scripts/bundles/send-bundles.ts --dir=${dir} --url=<site>/api/proposals/ingest`)
}

/**
 * Which Balder passengers are registered persons (#467, #470, #477). Nothing is confirmed until the answers are kept.
 *
 *   1. The list of candidates nobody has answered yet:
 *        npx tsx scripts/bundles/balder-matches.ts --file=<the passenger spreadsheet> [--production] [--write]
 *      --write writes data/balder/candidates.csv. Write «ja» or «nei» in its first column. A match on name
 *      and full birth date has «ja» filled in already: write «nei» to refuse it (an emptied cell is filled in again).
 *   2. Keep the answers:
 *        npx tsx scripts/bundles/balder-matches.ts --answers=data/balder/candidates.csv [--production] [--write]
 *      --write saves them in the private PROPOSALS bucket (--matches=<file>: a local file instead).
 *
 * A dry run unless --write. The graph is only read. The list holds names and birth dates: `data/` is gitignored.
 * `balder-day.ts` links the passengers who have a «ja»; a new answer takes effect when the day's bundle is made again.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import neo4j from 'neo4j-driver'
import { blocksToText } from '../../src/utils/portableText.ts'
import { PASSENGER_SHEET } from '../lib/balder.ts'
import {
  confirmed, findCandidates, listRows, mergeDecisions, parseCsv, parseDecisions, readAnswers, readSheetPassengers, shortlist, toCsv, undecided,
  type ArchivePerson,
} from '../lib/balder-match.ts'
import { matchStore } from '../lib/balder-store.ts'
import { loadEnv, WRITE } from '../lib/env.ts'
import { neo4jDriver } from '../lib/person-sync.ts'
import { readSheet } from '../lib/xlsx.ts'

loadEnv()

const arg = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const stop = (message: string): never => { console.error(message); process.exit(1) }

const file = arg('file'), answersFile = arg('answers')
if (!file === !answersFile) { console.error('give --file=<the passenger spreadsheet> for the list, or --answers=<the marked list> to keep the answers'); process.exit(2) }
const site = (arg('site') ?? 'https://forestboys.pages.dev').replace(/\/$/, '')
const out = resolve(arg('out') ?? 'data/balder/candidates.csv')

const store = await matchStore(arg('matches'))
const held = await store.read()
const stored = parseDecisions(held?.text ?? null)
console.log(`\nanswers kept in ${store.where}: ${confirmed(stored).size} «ja», ${stored.decisions.filter(d => !d.match).length} «nei»`)

const driver  = neo4jDriver()
const session = driver.session({ defaultAccessMode: neo4j.session.READ })

async function persons(): Promise<ArchivePerson[]> {
  const r = await session.run(
    `MATCH (p:Person)
     OPTIONAL MATCH (p)-[:HAS_CONTENT]->(d:Description)
     RETURN p.slug AS slug, p.canonicalName AS name, toString(p.birthYear) AS year, collect(d.content) AS content`)
  return r.records.map(x => ({
    slug: x.get('slug') as string,
    name: (x.get('name') as string | null) ?? '',
    birthYear: Number(String(x.get('year') ?? '').match(/\d{4}/)?.[0]) || null,
    text: (x.get('content') as string[]).map(c => { try { return blocksToText(JSON.parse(c)) } catch { return c } }).join('\n'),
  }))
}

try {
  if (file) {
    const passengers = readSheetPassengers(readSheet(readFileSync(resolve(file)), PASSENGER_SHEET))
    const people = await persons()
    const { list: open, contradicted, hidden, prefill } = shortlist(undecided(findCandidates(passengers, people), stored))
    const numbers = (list: { nr: number }[]) => [...new Set(list.map(c => c.nr))].sort((a, b) => a - b)
    console.log(`${passengers.length} passengers, ${people.length} persons: ${open.length} candidates for ${numbers(open).length} passengers wait for an answer`)
    console.log(`  ${prefill.size} have «ja» filled in (same name and birth date)`)
    console.log(`  left out: ${contradicted.length} where the birth data says another person`)
    if (hidden.length) console.log(`  left out: ${hidden.length} beside a match on name and birth date, for Balder nr. ${numbers(hidden).join(', ')}`)

    // Marks that are in the old list and not yet kept are carried over to the new one.
    const marks = existsSync(out) ? readAnswers(parseCsv(readFileSync(out, 'utf8'))).marks : new Map<string, string>()
    // What somebody has written wins over what is filled in.
    const rows = listRows(open, passengers, people, site, new Map([...[...prefill].map(k => [k, 'ja'] as const), ...marks]))
    const carried = rows.slice(1).filter(r => marks.has(`${r[1]}|${r[4]}`)).length
    // A mark on a row that was written by hand has no place in a new list, and must not be lost with the old one.
    const listed = new Set(rows.slice(1).map(r => `${r[1]}|${r[4]}`))
    const kept = new Set(stored.decisions.map(d => `${d.nr}|${d.person}`))
    const lost = [...marks.keys()].filter(k => !listed.has(k) && !kept.has(k))
    if (lost.length) stop(`${out} has ${lost.length} marked rows that are not kept and would not be in the new list: keep the answers first (--answers=${out})`)
    if (carried) console.log(`  ${carried} rows keep the mark they have in the list now`)
    if (!WRITE) console.log(`\n(dry run — pass --write to write ${out})`)
    else {
      mkdirSync(dirname(out), { recursive: true })
      writeFileSync(out, toCsv(rows))
      console.log(`\nwritten: ${out}`)
    }
  } else {
    const { answers, problems } = readAnswers(parseCsv(readFileSync(resolve(answersFile!), 'utf8')))
    const slugs = [...new Set(answers.map(a => a.person))]
    const found = await session.run('MATCH (p:Person) WHERE p.slug IN $slugs RETURN p.slug AS slug', { slugs })
    const there = new Set(found.records.map(r => r.get('slug') as string))
    for (const a of answers) if (!there.has(a.person)) problems.push(`Balder nr. ${a.nr}: no person «${a.person}» in this graph`)

    const merged = mergeDecisions(stored, answers, new Date().toISOString())
    problems.push(...merged.problems)
    if (problems.length) stop(`nothing is kept:\n${problems.map(p => `  ${p}`).join('\n')}`)

    console.log(`${answers.length} marked rows: ${merged.added.length} new, ${merged.changed.length} changed`)
    for (const d of merged.changed) console.log(`  changed: Balder nr. ${d.nr} is now «${d.match ? 'ja' : 'nei'}»`)
    if (!merged.added.length && !merged.changed.length) console.log('\nNothing new to keep.')
    else if (!WRITE) console.log(`\n(dry run — pass --write to save to ${store.where})`)
    else {
      const saved = await store.write(`${JSON.stringify(merged.next, null, 2)}\n`, held?.etag ?? null)
      if (saved === null) stop('the answers were changed by somebody else since they were read: run it again')
      console.log(`\nsaved to ${store.where}`)
    }
  }
} finally {
  await session.close()
  await driver.close()
}

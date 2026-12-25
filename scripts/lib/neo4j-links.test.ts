// `npm run test:neo4j` runs only what test/neo4j/ links to, so a test without a link would never run (#581).

import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../..', import.meta.url))
const folder = join(root, 'test/neo4j')
const tests = ['src', 'functions', 'scripts'].flatMap(dir =>
  readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter(file => file.endsWith('.neo4j.test.ts'))
    .map(file => join(dir, file)),
)
const linkName = (test: string) => test.replaceAll('/', '__')

describe('test/neo4j', () => {
  it('links every Neo4j test, under its path as the name', () => {
    const missing = tests.filter(test => {
      const link = join(folder, linkName(test))
      return !existsSync(link) || relative(root, realpathSync(link)) !== test
    })
    expect(missing.map(test => `ln -s "../../${test}" "test/neo4j/${linkName(test)}"`)).toEqual([])
  })

  it('holds nothing else', () => {
    const names = new Set(tests.map(linkName))
    const extra = readdirSync(folder).filter(name => !names.has(name) || !lstatSync(join(folder, name)).isSymbolicLink())
    expect(extra.map(name => `rm "test/neo4j/${name}"`)).toEqual([])
  })
})

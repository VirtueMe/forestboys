import { defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import { fileURLToPath, URL } from 'node:url'

// Kept apart from vite.config.ts: that one pulls in the PWA and devtools
// plugins and the Sanity proxy, none of which tests need.
// `npm run test:neo4j` runs the tests that need the local Neo4j: only then are its settings (.env) given to the tests.
// It sets NEO4J_LINKS=1 too, which runs only the links in test/neo4j/, one per `*.neo4j.test.ts`
// (scripts/lib/neo4j-links.test.ts holds them complete). Never both, or each test would run twice.
const NEO4J_TEST = process.env.NEO4J_TEST === '1'

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // The functions code imports '~/…' (functions/tsconfig.json paths): a test that mocks one of its modules needs it too.
      '~': fileURLToPath(new URL('./functions', import.meta.url)),
    },
  },
  test: {
    include: process.env.NEO4J_LINKS === '1' ? ['test/neo4j/*.ts'] : ['src/**/*.test.ts', 'functions/**/*.test.ts', 'scripts/**/*.test.ts', 'workers/**/*.test.ts'],
    environment: 'node',
    env: NEO4J_TEST ? { NEO4J_TEST: '1', ...loadEnv('', process.cwd(), 'NEO4J_') } : {},
  },
})

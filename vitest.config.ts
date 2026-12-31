import { configDefaults, defineConfig } from 'vitest/config'

// Runs of made-up accidents take seconds each: too long to repeat for every mutant, and the named tests have to find it alone.
const random = process.env['STRYKER_MUTATOR_WORKER'] === undefined ? [] : ['src/sync/random.test.ts', 'src/sync/exchange.test.ts']

// Unit tests only; the browser tests in e2e/ run on node:test.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    exclude: [...configDefaults.exclude, ...random],
    restoreMocks: true,
    setupFiles: ['src/jitless.ts'],
    pool: 'threads'
  }
})

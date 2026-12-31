import { configDefaults, defineConfig } from 'vitest/config'

// Runs of made-up accidents and whole browsers side by side take seconds each: too long to repeat for every mutant, and the
// named tests of each file have to find it alone.
const slow = ['random', 'exchange', 'together'].map((name) => `src/sync/${name}.test.ts`)
const isMutating = process.env['STRYKER_MUTATOR_WORKER'] !== undefined

// Unit tests only; the browser tests in e2e/ run on node:test.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    exclude: [...configDefaults.exclude, ...(isMutating ? slow : [])],
    restoreMocks: true,
    testTimeout: 60_000, // instrumented for mutants, on GitHub's machines, the longer ones take past the 5 s of the default
    setupFiles: ['src/jitless.ts'],
    pool: 'threads'
  }
})

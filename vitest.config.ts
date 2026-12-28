import { defineConfig } from 'vitest/config'

// Unit tests only; the browser tests in e2e/ run on node:test.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    restoreMocks: true,
    setupFiles: ['src/jitless.ts'],
    pool: 'threads'
  }
})

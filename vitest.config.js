import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.js'],
    setupFiles: ['tests/_setup.js'],
    exclude: ['node_modules', 'dist', 'dist-electron'],
    reporters: ['default'],
  },
})

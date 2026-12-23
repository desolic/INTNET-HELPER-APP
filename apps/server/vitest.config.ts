import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    // Die Tests teilen sich eine Testdatenbank und leeren sie vor jedem Test. Deshalb nacheinander ausführen.
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 60000,
  },
})

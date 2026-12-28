import { configDefaults, defineConfig } from 'vitest/config'

// Vitest 4 no longer skips dist by itself, so after a build it would also run the compiled copies
// of the tests, which look for their files in the wrong folders (ADR-133).
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, 'dist/**'] },
})

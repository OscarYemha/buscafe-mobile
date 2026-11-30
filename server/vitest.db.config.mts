import { defineConfig } from 'vitest/config';

/*
 * Tests contra un Postgres real (npm run test:db). Comparten la base, así
 * que corren de a un archivo. Ver src/test/db/guard.ts.
 */
export default defineConfig({
    test: {
        include: ['src/**/*.db.test.ts'],
        exclude: ['dist/**', 'node_modules/**'],
        setupFiles: ['src/test/db/guard.ts'],
        fileParallelism: false,
        testTimeout: 20000,
    },
});

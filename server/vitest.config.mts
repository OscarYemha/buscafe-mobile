import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: ['src/**/*.test.ts'],
        // Los de base real van aparte: npm run test:db (vitest.db.config.mts).
        exclude: ['dist/**', 'node_modules/**', 'src/**/*.db.test.ts'],
    },
});
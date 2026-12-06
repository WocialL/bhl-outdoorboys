import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

export default defineConfig({
  root: repoRoot,
  resolve: {
    alias: [
      { find: /^expo-location$/, replacement: fileURLToPath(new URL('../../apps/mobile/test-mocks/expo-location.ts', import.meta.url)) },
      { find: /^expo-task-manager$/, replacement: fileURLToPath(new URL('../../apps/mobile/test-mocks/expo-task-manager.ts', import.meta.url)) },
      { find: /^expo-sqlite$/, replacement: fileURLToPath(new URL('../../apps/mobile/test-mocks/expo-sqlite.ts', import.meta.url)) },
      { find: /^expo-crypto$/, replacement: fileURLToPath(new URL('../../apps/mobile/test-mocks/expo-crypto.ts', import.meta.url)) },
      { find: /^expo-battery$/, replacement: fileURLToPath(new URL('../../apps/mobile/test-mocks/expo-battery.ts', import.meta.url)) },
      { find: /^expo-network$/, replacement: fileURLToPath(new URL('../../apps/mobile/test-mocks/expo-network.ts', import.meta.url)) },
      { find: /^react-native$/, replacement: fileURLToPath(new URL('../../apps/mobile/test-mocks/react-native.ts', import.meta.url)) },
    ],
  },
  esbuild: {
    tsconfigRaw: '{"compilerOptions":{"jsx":"automatic","target":"ES2022","module":"ESNext"}}',
  },
  test: {
    include: ['packages/core/test/**/*.test.ts', 'apps/mobile/src/**/*.test.ts'],
    testTimeout: 15_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      reportsDirectory: 'packages/core/coverage',
      include: ['packages/core/src/**/*.ts', 'apps/mobile/src/**/*.{ts,tsx}', 'apps/mobile/App.tsx'],
      exclude: [
        'packages/core/src/index.ts',
        'packages/core/src/sync/transport.ts',
        'apps/mobile/src/**/*.test.ts',
      ],
    },
  },
});

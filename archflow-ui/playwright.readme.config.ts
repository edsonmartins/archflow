import { defineConfig, devices } from '@playwright/test';

/**
 * Captura das telas do README (`npm run screenshots:readme`), fora da suíte e2e normal.
 *
 * A UI é a de verdade (o dev server do Vite); só os dados vêm de uma API mockada em `e2e/readme/telas.shots.ts`.
 * Porta própria e `reuseExistingServer: false` para não fotografar um servidor que já estava no ar com outro código.
 * Os PNGs vão para `docs/images/telas/` na raiz do repositório.
 */
export default defineConfig({
  testDir: './e2e/readme',
  testMatch: 'telas.shots.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:4391',
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    locale: 'en-US',
    timezoneId: 'UTC',
    colorScheme: 'light',
    trace: 'off',
    video: 'off',
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 4391 --strictPort',
    url: 'http://127.0.0.1:4391',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});

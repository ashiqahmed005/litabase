import { defineConfig } from '@playwright/test';

export default defineConfig({
  testMatch: '**/*.visual.js',
  outputDir: '../test-results/visual',
  snapshotPathTemplate: '{testDir}/screenshots/{projectName}/{arg}{ext}',
  updateSnapshots: 'none',
  reporter: [['list'], ['html', { outputFolder: '../playwright-report/visual', open: 'never' }]],
  use: {
    baseURL: 'http://litabase.test',
    timezoneId: 'UTC',
    locale: 'en-US',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});

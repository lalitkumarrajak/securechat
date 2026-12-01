import { defineConfig } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

// E2E_PORT lets two copies of the repo (git worktrees) run their tests at once: the fake services sit on the next port.
const PORT = Number(process.env.E2E_PORT || 4321);
const FAKE = PORT + 1;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chattrix-e2e-'));
// Sanga Songs for the tests: two songs in the server's songs folder (a quiet 440 Hz tone each).
const songsDir = path.join(dataDir, 'songs');
fs.mkdirSync(songsDir, { recursive: true });
function tone(seconds: number, rate = 8000) {
  const n = Math.floor(seconds * rate), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 6000), 44 + i * 2);
  return b;
}
fs.writeFileSync(path.join(songsDir, 'Monsoon Drive - The Testers.wav'), tone(60));
fs.writeFileSync(path.join(songsDir, 'Test Song 2 - The Testers.wav'), tone(30));

// Runs the built app (npm run build first) against a throwaway SQLite database, in the system Chrome.
export default defineConfig({
  testDir: '.',
  outputDir: './.artifacts',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: 'chrome',
    headless: true,
    permissions: ['notifications', 'microphone', 'camera', 'clipboard-read', 'clipboard-write', 'geolocation'],
    geolocation: { latitude: 28.6129, longitude: 77.2295, accuracy: 12 },
    // Fake microphone for voice messages; keep every "phone" window visible (not backgrounded),
    // since presence correctly treats hidden tabs as away.
    launchOptions: {
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required',
        '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
    },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: [{
    command: 'node e2e/fake-services.mjs',
    cwd: path.join(import.meta.dirname, '..'),
    url: `http://localhost:${FAKE}/article`,
    env: { FAKE_PORT: String(FAKE) },
    reuseExistingServer: false,
  }, {
    command: 'node server/index.js',
    cwd: path.join(import.meta.dirname, '..'),
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,
    env: {
      PORT: String(PORT), DATA_DIR: dataDir, SONGS_DIR: songsDir, SIGNUPS_PER_HOUR: '1000', PRESENCE_SWEEP_MS: '500', // real 45 s presence timeout
      KLIPY_API_KEY: 'test', KLIPY_BASE_URL: `http://localhost:${FAKE}`, ITUNES_BASE_URL: `http://localhost:${FAKE}`, APPLE_RSS_BASE_URL: `http://localhost:${FAKE}`, PREVIEW_ALLOW_PRIVATE: '1',
      GEOIP_URL: `http://localhost:${FAKE}/geo/{ip}`, GEOIP_ALLOW_PRIVATE: '1',
      GAME_TEST_DICE: '6,3,2,6,4,6,5', // e2e/games.spec.ts plays these in order
      REMINDER_SCAN_MS: '1000', // calendar.spec.ts waits for a reminder
    },
  }],
});

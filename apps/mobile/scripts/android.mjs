// `npm run android [-- --device <id>]`: build, install and start the app on an Android device.
//
// macOS/Linux: plain `expo run:android`.
// Windows: React Native's native C++ build breaks when paths exceed 260 characters, which happens as soon
// as the repo sits in a normal folder (C:\Users\<name>\Documents\...). So the native build runs in a copy
// at a short path (HEXTROP_BUILD_DIR, default C:\s), and Metro serves JavaScript from this folder as usual,
// so code edits here hot-reload. The copy is only rebuilt natively when dependencies or app.json change.
import { spawnSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const run = (cmd, argv, opts = {}) => {
  const r = spawnSync(cmd, argv, { stdio: 'inherit', shell: true, ...opts });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

if (process.platform !== 'win32' || here.length <= 12) {
  run('npx', ['expo', 'prebuild', '--platform', 'android', '--no-install'], { cwd: here });
  run('npx', ['expo', 'run:android', ...args], { cwd: here });
  process.exit(0);
}

const root = process.env.HEXTROP_BUILD_DIR || 'C:\\s';
const app = join(root, 'm');
const core = join(root, 'core');
const mirror = (src, dst) => {
  // robocopy exit codes below 8 mean success. Excluded folders are neither copied nor purged.
  // Generated native projects are excluded by full path, so local modules' own android/ios folders
  // (modules/hextrop-ble/android) are still copied.
  // Both sides are listed so /MIR does not purge the mirror's generated android/ folder either.
  const xd = ['node_modules', '.expo', 'dist', ...['android', 'ios'].flatMap((d) => [join(src, d), join(dst, d)])];
  const r = spawnSync('robocopy', [src, dst, '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/XD', ...xd], { stdio: 'inherit' });
  if ((r.status ?? 16) >= 8) process.exit(1);
};

console.log(`Windows: building native code in ${app} (short path), JavaScript is served from ${here}`);
mirror(here, app);
mirror(resolve(here, '../../packages/core'), core);
// In the copy, core sits next to the app instead of two levels up.
for (const f of ['package.json', 'package-lock.json']) {
  const p = join(app, f);
  if (existsSync(p)) writeFileSync(p, readFileSync(p, 'utf8').replaceAll('../../packages/core', '../core'));
}
run('npm', ['install', '--no-audit', '--no-fund'], { cwd: app });

const env = { ...process.env, HEXTROP_CXX_DIR: join(root, 'x') };
// Release builds otherwise compile C++ for all 4 ABIs (incl. emulator x86/x86_64): 4x the time for a phone.
if (args.includes('release')) env.ORG_GRADLE_PROJECT_reactNativeArchitectures ??= 'arm64-v8a';
// Re-apply app.json/app.config.js to the native project every time (permissions, keys, plugins).
run('npx', ['expo', 'prebuild', '--platform', 'android', '--no-install'], { cwd: app, env });
run('npx', ['expo', 'run:android', '--no-bundler', ...args], { cwd: app, env });

// A release build carries its own JS bundle and runs without a PC: nothing to serve.
if (args.includes('release')) process.exit(0);
// Debug build installed; now serve JS from the real project folder.
spawn('npx', ['expo', 'start', '--dev-client'], { cwd: here, stdio: 'inherit', shell: true });

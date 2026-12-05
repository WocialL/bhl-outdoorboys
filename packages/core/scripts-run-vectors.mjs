// Regenerates docs/protocol-vectors.json (cross-platform replacement for `UPDATE_VECTORS=1 vitest ...`).
import { spawnSync } from 'node:child_process';
const r = spawnSync('npx', ['vitest', 'run', 'test/vectors.test.ts'], { stdio: 'inherit', shell: true, env: { ...process.env, UPDATE_VECTORS: '1' } });
process.exit(r.status ?? 1);

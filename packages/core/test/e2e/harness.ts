import { ChildProcess, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SERVER_DIR = resolve(import.meta.dirname, '../../../../server');
let built: string | null = null;

/** Compiles the Go server once per process and returns the binary path. */
export function buildServer(): string {
  if (built) return built;
  const out = join(mkdtempSync(join(tmpdir(), 'hextrop-bin-')), process.platform === 'win32' ? 'hextrop-server.exe' : 'hextrop-server');
  const r = spawnSync('go', ['build', '-o', out, './cmd/hextrop-server'], { cwd: SERVER_DIR, stdio: 'inherit' });
  if (r.status !== 0) throw new Error('go build failed');
  built = out;
  return out;
}

const freePort = (): Promise<number> =>
  new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => res(p));
    });
    s.on('error', rej);
  });

export interface RunningServer {
  url: string;
  dbPath: string;
  stop(): Promise<void>;
  /** Stop and start again on the same database (persistence check). */
  restart(): Promise<void>;
}

export async function startServer(opts: { dbDir?: string; env?: Record<string, string> } = {}): Promise<RunningServer> {
  const bin = buildServer();
  const dir = opts.dbDir ?? mkdtempSync(join(tmpdir(), 'hextrop-db-'));
  const ownsDir = !opts.dbDir;
  const dbPath = join(dir, 'e2e.db');
  const port = await freePort();
  let proc: ChildProcess | null = null;
  const url = `http://127.0.0.1:${port}`;

  const launch = async () => {
    proc = spawn(bin, [], { env: { ...process.env, HEXTROP_ADDR: `127.0.0.1:${port}`, HEXTROP_DB: dbPath, ...opts.env }, stdio: ['ignore', 'ignore', 'inherit'] });
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(url + '/healthz')).ok) return;
      } catch {
        /* not up yet */
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('server did not start');
  };
  const halt = () =>
    new Promise<void>((res) => {
      if (!proc) return res();
      proc.once('exit', () => res());
      proc.kill();
      proc = null;
    });
  await launch();
  return {
    url,
    dbPath,
    stop: async () => {
      await halt();
      if (ownsDir) try { rmSync(dir, { recursive: true, force: true }); } catch { /* sqlite file may linger on Windows */ }
    },
    restart: async () => {
      await halt();
      await new Promise((r) => setTimeout(r, 200));
      await launch();
    },
  };
}

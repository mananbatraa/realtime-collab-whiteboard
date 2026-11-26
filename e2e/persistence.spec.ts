import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { drag, openBoard, shapes, uniqueRoom } from './helpers';

const PORT = Number(process.env.E2E_RESTART_PORT ?? 4410);
const BASE = `http://127.0.0.1:${PORT}`;

function startServer(dataDir: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['server/dist/index.js'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      PERSISTENCE: 'file',
      DATA_DIR: dataDir,
      STATIC_DIR: 'client/dist',
      LOG_LEVEL: 'warn',
    },
    stdio: 'inherit',
  });
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 10_000;
    const poll = async () => {
      try {
        const res = await fetch(`${BASE}/healthz`);
        if (res.ok) return resolve(child);
      } catch {
        // not up yet
      }
      if (Date.now() > deadline) return reject(new Error('server did not start'));
      setTimeout(poll, 100);
    };
    child.once('exit', (code) => reject(new Error(`server exited early (${code})`)));
    void poll();
  });
}

function stopServer(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    child.removeAllListeners('exit');
    child.once('exit', () => resolve());
    child.kill('SIGTERM'); // graceful: flushes every room to disk
  });
}

test('the board survives a server restart and clients reconnect on their own', async ({ browser }) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wb-e2e-'));
  let server = await startServer(dataDir);
  try {
    const room = uniqueRoom('restart');
    const page = await openBoard(browser, room, BASE);
    await page.keyboard.press('r');
    await drag(page, [300, 300], [450, 420]);
    await page.keyboard.press('a');
    await drag(page, [500, 300], [700, 300]);
    await expect(shapes(page)).toHaveCount(2);

    await stopServer(server);
    await expect(page.getByTestId('connection-status')).not.toHaveText('Live');

    server = await startServer(dataDir);
    await expect(page.getByTestId('connection-status')).toHaveText('Live', { timeout: 15_000 });

    // A brand-new visitor gets the board from disk, not from the open tab.
    const fresh = await openBoard(browser, room, BASE);
    await expect(shapes(fresh)).toHaveCount(2);
    await expect(shapes(fresh, 'rect')).toHaveAttribute('width', '150');
  } finally {
    await stopServer(server);
    await rm(dataDir, { recursive: true, force: true });
  }
});

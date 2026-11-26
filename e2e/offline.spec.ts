import { expect, test, type BrowserContext, type WebSocketRoute } from '@playwright/test';
import { drag, openBoard, shapes, uniqueRoom } from './helpers';

/**
 * Puts a switch between a browser context and the sync server. Offline
 * closes open sockets and refuses new ones (HTTP still works, so the page
 * can reload), which is what a dropped Wi-Fi looks like to the client.
 */
async function networkSwitch(context: BrowserContext) {
  let online = true;
  const open = new Set<WebSocketRoute>();
  await context.routeWebSocket(/\/ws\//, (ws) => {
    if (!online) {
      void ws.close();
      return;
    }
    open.add(ws);
    ws.connectToServer();
  });
  return {
    async offline() {
      online = false;
      await Promise.all([...open].map((ws) => ws.close()));
      open.clear();
    },
    online() {
      online = true;
    },
  };
}

test('edits made offline survive a reload and sync when the connection is back', async ({ browser, baseURL }) => {
  const room = uniqueRoom('offline');
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const net = await networkSwitch(context);
  const alice = await context.newPage();
  await alice.goto(`${baseURL}/?room=${room}`);
  await expect(alice.getByTestId('connection-status')).toHaveText('Live');

  await alice.keyboard.press('r');
  await drag(alice, [300, 300], [400, 400]);
  const bob = await openBoard(browser, room, baseURL);
  await expect(shapes(bob, 'rect')).toHaveCount(1);

  await net.offline();
  await expect(alice.getByTestId('connection-status')).toHaveText(/Offline|Connecting/);
  await alice.keyboard.press('o');
  await drag(alice, [600, 300], [700, 380]);
  await expect(shapes(alice, 'ellipse')).toHaveCount(1);

  // Reload while still offline: the board comes back from IndexedDB,
  // including the edit the server has never seen.
  await alice.reload();
  await expect(shapes(alice, 'rect')).toHaveCount(1);
  await expect(shapes(alice, 'ellipse')).toHaveCount(1);
  await expect(alice.getByTestId('connection-status')).not.toHaveText('Live');

  // Bob meanwhile only has what reached the server.
  await bob.waitForTimeout(300);
  await expect(shapes(bob, 'ellipse')).toHaveCount(0);

  // Back online: the offline edit reaches Bob without Alice doing anything.
  net.online();
  await expect(alice.getByTestId('connection-status')).toHaveText('Live', { timeout: 15_000 });
  await expect(shapes(bob, 'ellipse')).toHaveCount(1);
  await expect(shapes(bob)).toHaveCount(2);
  await context.close();
});

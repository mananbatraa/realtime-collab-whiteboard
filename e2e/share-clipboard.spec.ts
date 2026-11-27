import { expect, test } from '@playwright/test';
import { WebSocket } from 'ws';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import { drag, openBoard, setName, shapes, uniqueRoom } from './helpers';

test.describe('view-only links', () => {
  test('a viewer watches live but cannot change the board', async ({ browser, baseURL }) => {
    const room = uniqueRoom('view');
    const editorContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const alice = await editorContext.newPage();
    await alice.goto(`${baseURL}/?room=${room}`);
    await expect(alice.getByTestId('connection-status')).toHaveText('Live');
    await alice.keyboard.press('r');
    await drag(alice, [300, 300], [400, 380]);

    // Copy the view-only link from the share menu.
    await alice.getByRole('button', { name: 'Share' }).click();
    await alice.getByRole('menuitem', { name: /Copy view-only link/ }).click();
    await expect(alice.getByRole('button', { name: 'View link copied' })).toBeVisible();
    const link = await alice.evaluate(() => navigator.clipboard.readText());
    expect(link).toMatch(/\?view=[A-Za-z0-9_-]+$/);
    expect(link).not.toContain(room);

    const viewerContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const viewer = await viewerContext.newPage();
    await viewer.goto(link);
    await expect(viewer.getByTestId('connection-status')).toHaveText('Live');
    await expect(viewer.getByTestId('view-only-badge')).toBeVisible();
    await expect(shapes(viewer, 'rect')).toHaveCount(1);
    await setName(viewer, 'Watcher');
    await expect(alice.getByTitle('Watcher (viewing)')).toBeVisible();

    // Live updates reach the viewer.
    await alice.keyboard.press('o');
    await drag(alice, [600, 300], [700, 380]);
    await expect(shapes(viewer, 'ellipse')).toHaveCount(1);

    // The viewer has no drawing tools, and dragging or deleting changes nothing.
    await expect(viewer.getByRole('button', { name: /Rectangle/ })).toHaveCount(0);
    await viewer.keyboard.press('r');
    await drag(viewer, [100, 500], [200, 600]);
    await drag(viewer, [350, 340], [900, 700]);
    await viewer.keyboard.press('Control+a');
    await viewer.keyboard.press('Delete');
    await expect(shapes(viewer)).toHaveCount(2);

    await expect(shapes(viewer, 'rect')).toHaveAttribute('x', '300');

    // A modified client that writes to the document anyway reaches nobody:
    // the server drops updates from view-only connections.
    const token = new URL(link).searchParams.get('view')!;
    const doc = new Y.Doc();
    const rogue = new WebsocketProvider(`${baseURL!.replace(/^http/, 'ws')}/ws/view`, token, doc, {
      WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
      disableBc: true,
    });
    await expect.poll(() => rogue.synced).toBe(true);
    expect(doc.getMap('shapes').size).toBe(2);
    doc.transact(() => {
      const shape = new Y.Map<unknown>();
      for (const [k, v] of Object.entries({ type: 'rect', x: 0, y: 0, w: 900, h: 900, z: 99 })) shape.set(k, v);
      doc.getMap('shapes').set('rogue', shape);
      doc.getMap('shapes').clear();
    });
    await alice.keyboard.press('l');
    await drag(alice, [300, 600], [500, 620]);
    await expect(shapes(viewer, 'line')).toHaveCount(1);
    await expect(shapes(alice)).toHaveCount(3);
    rogue.destroy();
    doc.destroy();

    // An edit link still works as before.
    await alice.getByRole('button', { name: 'Share' }).click();
    await alice.getByRole('menuitem', { name: /Copy edit link/ }).click();
    expect(await alice.evaluate(() => navigator.clipboard.readText())).toContain(`room=${room}`);
  });

  test('a forged view link does not connect', async ({ browser, baseURL }) => {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`${baseURL}/?view=${'A'.repeat(48)}`);
    await expect(page.getByTestId('view-only-badge')).toBeVisible();
    await expect(page.getByTestId('connection-status')).not.toHaveText('Live', { timeout: 2000 });
  });
});

test.describe('clipboard and keyboard', () => {
  test('copies shapes from one board and pastes them into another', async ({ browser, baseURL }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const source = await context.newPage();
    await source.goto(`${baseURL}/?room=${uniqueRoom('src')}`);
    await expect(source.getByTestId('connection-status')).toHaveText('Live');
    await source.keyboard.press('r');
    await drag(source, [300, 300], [400, 380]);
    await source.keyboard.press('o');
    await drag(source, [450, 300], [520, 380]);
    await source.keyboard.press('v');
    await source.keyboard.press('Control+a');
    await source.keyboard.press('Control+c');
    const copied = await source.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain('whiteboard/shapes');

    const targetRoom = uniqueRoom('dst');
    const target = await context.newPage();
    await target.goto(`${baseURL}/?room=${targetRoom}`);
    await expect(target.getByTestId('connection-status')).toHaveText('Live');
    await target.mouse.move(640, 500);
    await target.keyboard.press('Control+v');
    await expect(shapes(target)).toHaveCount(2);
    await expect(target.getByTestId('selection')).toHaveCount(2);

    // Someone else in the target room sees the paste, and arrow-key nudges.
    const bob = await openBoard(browser, targetRoom, baseURL);
    await expect(shapes(bob)).toHaveCount(2);
    const before = Number(await shapes(bob, 'rect').getAttribute('x'));
    await target.keyboard.press('Shift+ArrowRight');
    await target.keyboard.press('ArrowRight');
    await expect(shapes(bob, 'rect')).toHaveAttribute('x', String(before + 11));

    // Cut removes them, undo brings them back.
    await target.keyboard.press('Control+x');
    await expect(shapes(bob)).toHaveCount(0);
    await target.keyboard.press('Control+z');
    await expect(shapes(bob)).toHaveCount(2);
  });
});

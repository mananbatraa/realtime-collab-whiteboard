import { expect, test } from '@playwright/test';
import { drag, openBoard, setName, shapes, uniqueRoom } from './helpers';

test.describe('real-time collaboration', () => {
  test('shapes drawn by one person appear for another, live', async ({ browser, baseURL }) => {
    const room = uniqueRoom();
    const alice = await openBoard(browser, room, baseURL);
    const bob = await openBoard(browser, room, baseURL);

    await alice.keyboard.press('r');
    await drag(alice, [300, 300], [450, 400]);
    await expect(shapes(bob, 'rect')).toHaveCount(1);

    await alice.keyboard.press('a');
    await drag(alice, [300, 500], [600, 480]);
    await expect(shapes(bob, 'arrow')).toHaveCount(1);

    // Freehand strokes stream point by point.
    await bob.keyboard.press('p');
    await bob.mouse.move(700, 300);
    await bob.mouse.down();
    for (let i = 0; i <= 30; i++) await bob.mouse.move(700 + i * 6, 300 + Math.sin(i / 4) * 40);
    await bob.mouse.up();
    await expect(shapes(alice, 'freehand')).toHaveCount(1);

    await bob.keyboard.press('t');
    await bob.mouse.click(320, 600);
    await bob.keyboard.type('Ship it Friday');
    await bob.keyboard.press('Enter');
    await expect(alice.locator('svg text')).toHaveText('Ship it Friday');

    await expect(alice.getByTestId('shape-count')).toHaveText('4 shapes');
    await expect(bob.getByTestId('shape-count')).toHaveText('4 shapes');
  });

  test('moving and deleting a shape syncs', async ({ browser, baseURL }) => {
    const room = uniqueRoom();
    const alice = await openBoard(browser, room, baseURL);
    const bob = await openBoard(browser, room, baseURL);

    await alice.getByRole('button', { name: 'Fill #a5d8ff' }).click();
    await alice.keyboard.press('r');
    await drag(alice, [300, 300], [400, 400]);
    await alice.keyboard.press('v');
    await drag(alice, [350, 350], [550, 450]);

    const rect = shapes(bob, 'rect');
    await expect(rect).toHaveAttribute('x', '500');
    await expect(rect).toHaveAttribute('y', '400');
    await expect(rect).toHaveAttribute('fill', '#a5d8ff');

    // Bob deletes it; Alice's selection of it disappears too.
    await bob.mouse.click(550, 450);
    await bob.keyboard.press('Delete');
    await expect(shapes(alice)).toHaveCount(0);
    await expect(alice.getByTestId('selection')).toHaveCount(0);
  });

  test('undo only reverts your own changes', async ({ browser, baseURL }) => {
    const room = uniqueRoom();
    const alice = await openBoard(browser, room, baseURL);
    const bob = await openBoard(browser, room, baseURL);

    await alice.keyboard.press('r');
    await drag(alice, [260, 300], [360, 400]);
    await expect(shapes(bob, 'rect')).toHaveCount(1);
    await bob.keyboard.press('o');
    await drag(bob, [500, 300], [600, 400]);
    await expect(shapes(alice, 'ellipse')).toHaveCount(1);

    await alice.keyboard.press('Control+z');
    await expect(shapes(alice, 'rect')).toHaveCount(0);
    await expect(shapes(bob, 'rect')).toHaveCount(0);
    await expect(shapes(alice, 'ellipse')).toHaveCount(1);
    await expect(shapes(bob, 'ellipse')).toHaveCount(1);

    await alice.keyboard.press('Control+Shift+z');
    await expect(shapes(bob, 'rect')).toHaveCount(1);
  });

  test('shows other people’s cursors, names and selections', async ({ browser, baseURL }) => {
    const room = uniqueRoom();
    const alice = await openBoard(browser, room, baseURL);
    const bob = await openBoard(browser, room, baseURL);
    await setName(alice, 'Alice');

    await expect(bob.getByTestId('peer-avatar')).toHaveCount(1);
    await alice.mouse.move(640, 420);
    const cursor = bob.getByTestId('peer-cursor');
    await expect(cursor).toHaveText('Alice');
    await expect(cursor).toHaveAttribute('style', /translate\(640px, 420px\)/);

    await alice.keyboard.press('r');
    await drag(alice, [300, 300], [400, 400]);
    await expect(bob.getByTestId('peer-selection')).toHaveCount(1);

    await setName(alice, 'Alice B');
    await expect(cursor).toHaveText('Alice B');

    // When Alice leaves, her cursor and avatar go away.
    await alice.context().close();
    await expect(bob.getByTestId('peer-cursor')).toHaveCount(0);
    await expect(bob.getByTestId('peer-avatar')).toHaveCount(0);
  });

  test('a late joiner and a reload both see the current board', async ({ browser, baseURL }) => {
    const room = uniqueRoom();
    const alice = await openBoard(browser, room, baseURL);
    await alice.keyboard.press('l');
    await drag(alice, [300, 200], [500, 260]);
    await alice.keyboard.press('o');
    await drag(alice, [600, 300], [700, 380]);

    const carol = await openBoard(browser, room, baseURL);
    await expect(shapes(carol)).toHaveCount(2);

    await alice.reload();
    await expect(alice.getByTestId('connection-status')).toHaveText('Live');
    await expect(shapes(alice)).toHaveCount(2);
  });

  test('rooms are isolated', async ({ browser, baseURL }) => {
    const one = await openBoard(browser, uniqueRoom('one'), baseURL);
    const two = await openBoard(browser, uniqueRoom('two'), baseURL);
    await one.keyboard.press('r');
    await drag(one, [300, 300], [400, 400]);
    await expect(shapes(one)).toHaveCount(1);
    await two.waitForTimeout(300);
    await expect(shapes(two)).toHaveCount(0);
  });

  test('a visit without a room gets a fresh shareable room in the URL', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\?room=[a-z2-9]{10}$/);
    await expect(page.getByTestId('connection-status')).toHaveText('Live');
  });
});

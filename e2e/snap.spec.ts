import { expect, test } from '@playwright/test';
import { drag, openBoard, shapes, uniqueRoom } from './helpers';

test.describe('snapping', () => {
  test('a dragged shape snaps to its neighbour with a guide, and everyone sees it aligned', async ({
    browser,
    baseURL,
  }) => {
    const room = uniqueRoom('snap');
    const alice = await openBoard(browser, room, baseURL);
    const bob = await openBoard(browser, room, baseURL);

    await alice.keyboard.press('r');
    await drag(alice, [300, 300], [400, 360]);
    await alice.keyboard.press('r');
    // Narrower than the first, so only the left edges can line up.
    await drag(alice, [600, 500], [660, 560]);
    await alice.keyboard.press('v');

    // Grab the second (unfilled) rectangle by its left edge and drag it so
    // that edge would land at 303.
    await alice.mouse.move(600, 530);
    await alice.mouse.down();
    await alice.mouse.move(303, 430, { steps: 10 });
    const guide = alice.getByTestId('snap-guide');
    await expect(guide).toHaveCount(1);
    await expect(guide).toHaveAttribute('x1', '300');
    await alice.mouse.up();
    await expect(guide).toHaveCount(0);

    const moved = shapes(bob, 'rect').nth(1);
    await expect(moved).toHaveAttribute('x', '300');
    await expect(moved).toHaveAttribute('y', '400');

    // Holding Alt moves freely: no guide, no pull.
    await alice.keyboard.down('Alt');
    await drag(alice, [300, 430], [503, 430]);
    await alice.keyboard.up('Alt');
    await expect(moved).toHaveAttribute('x', '503');
    await expect(alice.getByTestId('snap-guide')).toHaveCount(0);
  });

  test('a dragged shape snaps to equal spacing in a row, and everyone sees it evenly spaced', async ({
    browser,
    baseURL,
  }) => {
    const room = uniqueRoom('snap-spacing');
    const alice = await openBoard(browser, room, baseURL);
    const bob = await openBoard(browser, room, baseURL);

    // Two 60x60 rectangles with a 60 pixel gap between them (260..320).
    await alice.keyboard.press('r');
    await drag(alice, [200, 300], [260, 360]);
    await alice.keyboard.press('r');
    await drag(alice, [320, 300], [380, 360]);
    await alice.keyboard.press('r');
    await drag(alice, [600, 500], [660, 560]);
    await alice.keyboard.press('v');

    // Drag the third by its left edge so it would land at (437, 297): one
    // gap past the second rectangle is 440, and its top lines up at 300.
    await alice.mouse.move(600, 530);
    await alice.mouse.down();
    await alice.mouse.move(437, 327, { steps: 10 });
    const gaps = alice.getByTestId('spacing-guide');
    await expect(gaps).toHaveCount(2);
    await alice.mouse.up();
    await expect(gaps).toHaveCount(0);

    const moved = shapes(bob, 'rect').nth(2);
    await expect(moved).toHaveAttribute('x', '440');
    await expect(moved).toHaveAttribute('y', '300');
  });

  test('a resized shape snaps its dragged edge to a neighbour, and everyone sees the snapped size', async ({
    browser,
    baseURL,
  }) => {
    const room = uniqueRoom('snap-resize');
    const alice = await openBoard(browser, room, baseURL);
    const bob = await openBoard(browser, room, baseURL);

    await alice.keyboard.press('r');
    await drag(alice, [300, 300], [400, 360]);
    await alice.keyboard.press('r');
    // Same top, shorter: the new rectangle stays selected with its handles.
    await drag(alice, [500, 300], [560, 330]);
    await alice.keyboard.press('v');

    // Drag the bottom-right handle so the bottom edge would land at 356, 4px above the first's bottom.
    await alice.mouse.move(560, 330);
    await alice.mouse.down();
    await alice.mouse.move(590, 356, { steps: 10 });
    const guide = alice.getByTestId('snap-guide');
    await expect(guide).toHaveCount(1);
    await expect(guide).toHaveAttribute('y1', '360');
    await alice.mouse.up();
    await expect(guide).toHaveCount(0);

    const resized = shapes(bob, 'rect').nth(1);
    await expect(resized).toHaveAttribute('height', '60');
    await expect(resized).toHaveAttribute('width', '90');
  });
});

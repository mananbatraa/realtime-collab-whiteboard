import { expect, test } from '@playwright/test';
import { drag, openBoard, shapes, uniqueRoom } from './helpers';

test.describe('rotation and group transforms', () => {
  test('rotating a shape with its handle syncs, snaps with Shift and undoes', async ({ browser, baseURL }) => {
    const room = uniqueRoom('rotate');
    const alice = await openBoard(browser, room, baseURL);
    const bob = await openBoard(browser, room, baseURL);

    await alice.keyboard.press('r');
    await drag(alice, [300, 300], [400, 360]);
    await alice.keyboard.press('v');
    await expect(alice.getByTestId('rotate-handle')).toBeVisible();

    // The handle is 24px above the top edge; sweep it a quarter turn
    // clockwise around the centre (350, 330), snapping with Shift.
    await alice.keyboard.down('Shift');
    await drag(alice, [350, 276], [452, 334]);
    await alice.keyboard.up('Shift');
    const rect = shapes(bob, 'rect');
    await expect(rect).toHaveAttribute('transform', 'rotate(90 350 330)');
    await expect(rect).toHaveAttribute('width', '100');

    // The turned outline (now 320..380 x 280..380) is picked where it is
    // drawn: y = 379 is below where the unturned box ended.
    await alice.mouse.click(800, 600);
    await alice.mouse.click(350, 379);
    await expect(alice.getByTestId('selection')).toHaveCount(1);

    await alice.keyboard.press('Control+z');
    await expect(rect).not.toHaveAttribute('transform');
  });

  test('a multi-selection resizes and rotates as a group for everyone', async ({ browser, baseURL }) => {
    const room = uniqueRoom('group');
    const alice = await openBoard(browser, room, baseURL);
    const bob = await openBoard(browser, room, baseURL);

    await alice.keyboard.press('r');
    await drag(alice, [300, 300], [400, 360]);
    await alice.keyboard.press('r');
    await drag(alice, [500, 300], [600, 360]);
    await alice.keyboard.press('v');
    await alice.keyboard.press('Control+a');
    await expect(alice.getByTestId('group-selection')).toBeVisible();
    await expect(alice.getByTestId('resize-handle-se')).toHaveCount(0);

    // Drag the group's bottom-right corner: both shapes double about (300, 300).
    await drag(alice, [600, 360], [900, 420]);
    const rects = shapes(bob, 'rect');
    await expect(rects.nth(0)).toHaveAttribute('width', '200');
    await expect(rects.nth(0)).toHaveAttribute('x', '300');
    await expect(rects.nth(1)).toHaveAttribute('width', '200');
    await expect(rects.nth(1)).toHaveAttribute('x', '700');

    // Half a turn around the group centre (600, 360) swaps them over.
    await drag(alice, [600, 276], [600, 444]);
    await expect(rects.nth(0)).toHaveAttribute('transform', 'rotate(180 800 360)');
    await expect(rects.nth(0)).toHaveAttribute('x', '700');
    await expect(rects.nth(1)).toHaveAttribute('x', '300');

    // One undo step each.
    await alice.keyboard.press('Control+z');
    await expect(rects.nth(0)).toHaveAttribute('x', '300');
    await alice.keyboard.press('Control+z');
    await expect(rects.nth(1)).toHaveAttribute('x', '500');
  });
});

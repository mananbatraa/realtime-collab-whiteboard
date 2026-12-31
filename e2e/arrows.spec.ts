import { expect, test, type Page } from '@playwright/test';
import { drag, openBoard, shapes, uniqueRoom } from './helpers';

/** The arrow's drawn endpoints, rounded: [x1, y1, x2, y2]. */
const arrowEnds = (page: Page) =>
  shapes(page, 'arrow')
    .locator('line')
    .evaluate((el) => ['x1', 'y1', 'x2', 'y2'].map((k) => Math.round(Number(el.getAttribute(k)))));

test.describe('attached arrows', () => {
  test('an arrow follows its boxes when two people move them, and survives a delete', async ({ browser, baseURL }) => {
    const room = uniqueRoom('arrows');
    const alice = await openBoard(browser, room, baseURL);
    const bob = await openBoard(browser, room, baseURL);
    await alice.keyboard.press('r');
    await drag(alice, [300, 200], [400, 300]);
    await alice.keyboard.press('r');
    await drag(alice, [700, 200], [800, 300]);
    await alice.keyboard.press('a');
    await alice.mouse.move(350, 250);
    await expect(alice.getByTestId('attach-outline')).toHaveCount(1);
    await drag(alice, [350, 250], [750, 250]);
    await expect(shapes(bob, 'arrow')).toHaveCount(1);
    await expect.poll(() => arrowEnds(bob)).toEqual([405, 250, 695, 250]);

    // Each of them drags one box down by its outline. Alt skips snapping.
    await alice.keyboard.press('v');
    await bob.keyboard.press('v');
    await alice.keyboard.down('Alt');
    await bob.keyboard.down('Alt');
    await Promise.all([drag(alice, [300, 230], [300, 430]), drag(bob, [800, 230], [800, 430])]);
    await alice.keyboard.up('Alt');
    await bob.keyboard.up('Alt');
    for (const page of [alice, bob]) await expect.poll(() => arrowEnds(page)).toEqual([405, 450, 695, 450]);

    // Bob deletes the right box: the arrow stays. Undo brings the box back, still attached.
    await bob.keyboard.press('Delete');
    await expect(shapes(alice, 'rect')).toHaveCount(1);
    expect(await arrowEnds(alice)).toEqual([405, 450, 695, 450]);
    await bob.keyboard.press('Control+z');
    await expect(shapes(alice, 'rect')).toHaveCount(2);
    await bob.keyboard.down('Alt');
    await drag(bob, [800, 430], [900, 430]);
    await bob.keyboard.up('Alt');
    await expect.poll(() => arrowEnds(alice)).toEqual([405, 450, 795, 450]);
  });
});

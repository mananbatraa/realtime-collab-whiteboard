import { readFile } from 'node:fs/promises';
import { expect, test, type Locator } from '@playwright/test';
import { drag, openBoard, shapes, uniqueRoom } from './helpers';

/** Whether `inner` is drawn within `outer`, to half a pixel. */
async function isInside(inner: Locator, outer: Locator): Promise<boolean> {
  const [i, o] = [(await inner.boundingBox())!, (await outer.boundingBox())!];
  return (
    i.x >= o.x - 0.5 &&
    i.y >= o.y - 0.5 &&
    i.x + i.width <= o.x + o.width + 0.5 &&
    i.y + i.height <= o.y + o.height + 0.5
  );
}

test.describe('sticky notes and labels', () => {
  test('a note wraps its text, refits when a peer resizes it, and exports', async ({ browser, baseURL }) => {
    const room = uniqueRoom('notes');
    const alice = await openBoard(browser, room, baseURL);
    const bob = await openBoard(browser, room, baseURL);
    const words = 'Ask the design team which colours they want before the launch on Friday morning';

    await alice.keyboard.press('n');
    await alice.mouse.click(500, 350);
    await alice.keyboard.type(words);
    // The editor breaks lines where the finished note does, so nothing jumps.
    const typed = await alice.getByRole('textbox', { name: 'Text' }).evaluate((el) => ({
      font: parseFloat(getComputedStyle(el).fontSize),
      overflow: el.scrollHeight - el.clientHeight,
    }));
    expect(typed.overflow).toBeLessThanOrEqual(1);
    await alice.keyboard.press('Enter');

    const note = shapes(bob, 'note');
    const label = bob.locator('[data-label-for]');
    const lines = label.locator('tspan');
    await expect(note).toHaveAttribute('width', '160');
    await expect(label).toHaveAttribute('font-size', String(typed.font));
    expect((await lines.allTextContents()).join(' ')).toBe(words);
    expect(await lines.count()).toBeGreaterThan(3);
    expect(await isInside(label, note)).toBe(true);

    // Bob makes it wider: fewer lines, and Alice sees the same.
    const before = await lines.count();
    await bob.keyboard.press('v');
    await bob.mouse.click(430, 280);
    await drag(bob, [580, 430], [820, 430]);
    await expect(shapes(alice, 'note')).toHaveAttribute('width', '400');
    const aliceLines = alice.locator('[data-label-for] tspan');
    expect(await aliceLines.count()).toBeLessThan(before);
    expect(await aliceLines.allTextContents()).toEqual(await lines.allTextContents());
    expect(await isInside(label, note)).toBe(true);

    await alice.getByRole('button', { name: 'Export' }).click();
    const [file] = await Promise.all([
      alice.waitForEvent('download'),
      alice.getByRole('menuitem', { name: 'SVG vector' }).click(),
    ]);
    const svg = await readFile((await file.path())!, 'utf8');
    for (const line of await aliceLines.allTextContents()) expect(svg).toContain(`>${line}</tspan>`);
  });

  test('double-clicking inside a rectangle labels it for everyone, and the label moves with it', async ({
    browser,
    baseURL,
  }) => {
    const room = uniqueRoom('label');
    const alice = await openBoard(browser, room, baseURL);
    const bob = await openBoard(browser, room, baseURL);
    await alice.keyboard.press('r');
    await drag(alice, [300, 300], [500, 400]);
    await alice.keyboard.press('v');
    await alice.mouse.dblclick(400, 350);
    await alice.keyboard.type('Sync server');
    await alice.keyboard.press('Enter');

    const label = bob.locator('[data-label-for]');
    await expect(label).toHaveText('Sync server');
    // The rectangle has no fill, but its label can be grabbed.
    await drag(alice, [400, 350], [400, 550]);
    await expect(shapes(bob, 'rect')).toHaveAttribute('y', '500');
    expect(await isInside(label, shapes(bob, 'rect'))).toBe(true);
  });
});

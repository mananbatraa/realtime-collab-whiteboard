import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { drag, openBoard, shapes, uniqueRoom } from './helpers';

test.describe('resize and export', () => {
  test('resizing a shape with its handles syncs to everyone', async ({ browser, baseURL }) => {
    const room = uniqueRoom();
    const alice = await openBoard(browser, room, baseURL);
    const bob = await openBoard(browser, room, baseURL);

    await alice.keyboard.press('r');
    await drag(alice, [300, 300], [400, 360]);
    await alice.keyboard.press('v');
    await expect(alice.getByTestId('resize-handle-se')).toBeVisible();

    // Drag the bottom-right handle out; the top-left corner stays put.
    await drag(alice, [400, 360], [520, 460]);
    const rect = shapes(bob, 'rect');
    await expect(rect).toHaveAttribute('width', '220');
    await expect(rect).toHaveAttribute('height', '160');
    await expect(rect).toHaveAttribute('x', '300');

    // Line endpoints are handles too.
    await alice.keyboard.press('l');
    await drag(alice, [300, 600], [500, 600]);
    await alice.keyboard.press('v');
    await drag(alice, [500, 600], [560, 680]);
    const line = shapes(bob, 'line');
    await expect(line).toHaveAttribute('x2', '560');
    await expect(line).toHaveAttribute('y2', '680');
    await expect(line).toHaveAttribute('x1', '300');

    // Undo reverts the resize for both people.
    await alice.keyboard.press('Control+z');
    await expect(line).toHaveAttribute('x2', '500');
  });

  test('exports the board as PNG and SVG', async ({ browser, baseURL }) => {
    const room = uniqueRoom('export');
    const page = await openBoard(browser, room, baseURL);
    await page.getByRole('button', { name: 'Fill #a5d8ff' }).click();
    await page.keyboard.press('r');
    await drag(page, [300, 300], [500, 400]);
    await page.keyboard.press('t');
    await page.mouse.click(320, 450);
    await page.keyboard.type('Launch plan');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');

    const exportButton = page.getByRole('button', { name: 'Export' });
    await exportButton.click();
    const [png] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('menuitem', { name: 'PNG image' }).click(),
    ]);
    expect(png.suggestedFilename()).toMatch(new RegExp(`^whiteboard-${room}-\\d{4}-\\d{2}-\\d{2}\\.png$`));
    const bytes = await readFile((await png.path())!);
    expect(bytes.subarray(1, 4).toString('ascii')).toBe('PNG');
    // IHDR: width and height are big-endian at bytes 16 and 20. The drawing
    // is ~200px wide plus padding, rendered at 2x.
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    expect(width).toBeGreaterThanOrEqual(400);
    expect(width).toBeLessThan(600);
    expect(height).toBeGreaterThan(300);

    await exportButton.click();
    const [svg] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('menuitem', { name: 'SVG vector' }).click(),
    ]);
    const text = await readFile((await svg.path())!, 'utf8');
    expect(text).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(text).toContain('fill="#a5d8ff"');
    expect(text).toContain('Launch plan');
  });
});

import { expect, test } from '@playwright/test';
import { drag, openBoard, shapes, uniqueRoom } from './helpers';

test.describe('version history', () => {
  test('restores a saved version for everyone, and undo brings the newer board back', async ({ browser, baseURL }) => {
    const room = uniqueRoom('history');
    const alice = await openBoard(browser, room, baseURL);
    const bob = await openBoard(browser, room, baseURL);

    // Draw a rectangle and save that board as a version.
    await alice.keyboard.press('r');
    await drag(alice, [300, 300], [420, 380]);
    await alice.getByRole('button', { name: 'History' }).click();
    await alice.getByRole('button', { name: 'Save version' }).click();
    await expect(alice.getByTestId('history-notice')).toHaveText('Version saved');
    await expect(alice.getByRole('button', { name: /^Saved version/ })).toHaveCount(1);
    await alice.getByRole('button', { name: 'Close history' }).click();

    // Replace it with an ellipse.
    await alice.keyboard.press('Control+a');
    await alice.keyboard.press('Delete');
    await alice.keyboard.press('o');
    await drag(alice, [600, 300], [700, 400]);
    await expect(shapes(bob, 'ellipse')).toHaveCount(1);
    await expect(shapes(bob, 'rect')).toHaveCount(0);

    // Preview and restore the saved version.
    await alice.getByRole('button', { name: 'History' }).click();
    await alice.getByRole('button', { name: /^Saved version/ }).click();
    await expect(alice.getByAltText('Preview of the selected version')).toBeVisible();
    await expect(alice.getByTestId('history-preview')).toContainText('1 shape');
    await alice.getByRole('button', { name: 'Restore this version' }).click();
    await expect(alice.getByTestId('history-notice')).toContainText('Restored');

    for (const page of [alice, bob]) {
      await expect(shapes(page, 'rect')).toHaveCount(1);
      await expect(shapes(page, 'ellipse')).toHaveCount(0);
      await expect(shapes(page, 'rect')).toHaveAttribute('x', '300');
    }
    // The board as it was before the restore was kept as a version too.
    await expect(alice.getByRole('button', { name: /^Before a restore/ })).toHaveCount(1);

    // Restoring is one undo step.
    await alice.getByRole('button', { name: 'Close history' }).click();
    await alice.keyboard.press('Control+z');
    for (const page of [alice, bob]) {
      await expect(shapes(page, 'ellipse')).toHaveCount(1);
      await expect(shapes(page, 'rect')).toHaveCount(0);
    }
  });

  test('the "before a restore" version can bring back the board a restore replaced', async ({ browser, baseURL }) => {
    const room = uniqueRoom('history2');
    const alice = await openBoard(browser, room, baseURL);
    await alice.keyboard.press('r');
    await drag(alice, [300, 300], [400, 360]);
    await alice.getByRole('button', { name: 'History' }).click();
    await alice.getByRole('button', { name: 'Save version' }).click();
    await expect(alice.getByRole('button', { name: /^Saved version/ })).toHaveCount(1);
    await alice.getByRole('button', { name: 'Close history' }).click();

    await alice.keyboard.press('o');
    await drag(alice, [600, 300], [700, 400]);
    await expect(shapes(alice)).toHaveCount(2);

    await alice.getByRole('button', { name: 'History' }).click();
    await alice.getByRole('button', { name: /^Saved version/ }).click();
    await alice.getByRole('button', { name: 'Restore this version' }).click();
    await expect(shapes(alice)).toHaveCount(1);

    // A new visitor (no undo history) can still go back through the panel.
    const bob = await openBoard(browser, room, baseURL);
    await expect(shapes(bob)).toHaveCount(1);
    await bob.getByRole('button', { name: 'History' }).click();
    await bob.getByRole('button', { name: /^Before a restore/ }).click();
    await expect(bob.getByTestId('history-preview')).toContainText('2 shapes');
    await bob.getByRole('button', { name: 'Restore this version' }).click();
    for (const page of [alice, bob]) await expect(shapes(page)).toHaveCount(2);
  });
});

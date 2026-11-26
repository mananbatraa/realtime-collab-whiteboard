import { expect, type Browser, type Page } from '@playwright/test';

export function uniqueRoom(prefix = 'e2e'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Opens the board in a fresh browser context (a separate "person"). */
export async function openBoard(browser: Browser, room: string, baseURL?: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.goto(`${baseURL ?? ''}/?room=${room}`);
  await expect(page.getByTestId('connection-status')).toHaveText('Live');
  return page;
}

export async function setName(page: Page, name: string): Promise<void> {
  const input = page.getByRole('textbox', { name: 'Your name' });
  await input.fill(name);
  await input.press('Enter');
}

export async function drag(page: Page, from: [number, number], to: [number, number], steps = 8): Promise<void> {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps });
  await page.mouse.up();
}

export const shapes = (page: Page, type?: string) =>
  page.locator(type ? `svg [data-shape-type="${type}"]` : 'svg [data-shape-id]');

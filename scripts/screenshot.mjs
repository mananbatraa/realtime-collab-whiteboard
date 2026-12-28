// Renders docs/screenshot.png: three people on one board, a rotated sticky note
// and the History panel. Start a server first, e.g.
//   PORT=4500 PERSISTENCE=memory STATIC_DIR=client/dist node server/dist/index.js
//   node scripts/screenshot.mjs [out.png]
import { chromium } from '@playwright/test';
const base = `${process.env.BASE_URL ?? 'http://127.0.0.1:4500'}/?room=demo-board`;
const browser = await chromium.launch();
const open = async (name, scale = 1) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: scale });
  const p = await ctx.newPage();
  await p.goto(base);
  await p.getByTestId('connection-status').getByText('Live').waitFor();
  const n = p.getByRole('textbox', { name: 'Your name' });
  await n.fill(name);
  await n.press('Enter');
  return p;
};
const drag = async (p, a, b) => {
  await p.mouse.move(...a);
  await p.mouse.down();
  await p.mouse.move(...b, { steps: 8 });
  await p.mouse.up();
};
const style = async (p, stroke, fill) => {
  if (stroke) await p.getByRole('button', { name: `Stroke ${stroke}` }).click();
  if (fill) await p.getByRole('button', { name: fill === 'transparent' ? 'No fill' : `Fill ${fill}` }).click();
};
/** Writes inside a box; the tool has to be select. */
const label = async (p, at, s) => {
  await p.keyboard.press('v');
  await p.mouse.dblclick(...at);
  await p.keyboard.type(s);
  await p.keyboard.press('Enter');
  // Deselect, so the next style pick is for the next shape.
  await p.keyboard.press('Escape');
};
const me = await open('Manan', 2);
const priya = await open('Priya');
const leo = await open('Leo');

// Client box
await me.keyboard.press('Escape');
await style(me, '#1e1e1e', '#a5d8ff');
await me.keyboard.press('r');
await drag(me, [240, 200], [410, 310]);
await label(me, [325, 255], 'Client');
// Server box
await style(me, '#1e1e1e', '#b2f2bb');
await me.keyboard.press('r');
await drag(me, [560, 200], [760, 310]);
await label(me, [660, 255], 'Sync server');
await me.keyboard.press('Escape');
await style(me, '#1971c2', 'transparent');
await me.keyboard.press('a');
await drag(me, [415, 255], [555, 255]);
// History ellipse (Priya)
await style(priya, '#1e1e1e', '#ffec99');
await priya.keyboard.press('o');
await drag(priya, [560, 400], [760, 500]);
await label(priya, [660, 450], 'History');
await style(priya, '#1971c2', 'transparent');
await priya.keyboard.press('a');
await drag(priya, [660, 315], [660, 395]);
// Rotated sticky note (Leo)
await style(leo, '#1e1e1e', 'transparent');
await leo.keyboard.press('n');
await drag(leo, [230, 390], [390, 510]);
await leo.keyboard.type('Ship on Friday! Priya writes the release notes');
await leo.keyboard.press('Enter');
await leo.keyboard.press('v');
const h = await leo.getByTestId('rotate-handle').boundingBox();
const hx = h.x + h.width / 2,
  hy = h.y + h.height / 2,
  cx = 310,
  cy = 450;
const a = -0.14,
  r = 3 * (cy - hy);
await drag(leo, [hx, hy], [cx + r * Math.sin(a), cy - r * Math.cos(a)]);
await leo.mouse.click(500, 650);
// Pen squiggle (Leo)
await style(leo, '#e03131', 'transparent');
await leo.keyboard.press('p');
await leo.mouse.move(110, 590);
await leo.mouse.down();
for (let i = 0; i <= 40; i++) await leo.mouse.move(110 + i * 6, 590 + Math.sin(i / 5) * 28);
await leo.mouse.up();
await leo.keyboard.press('v');
// Save a version, open history on Manan's screen
await me.keyboard.press('v');
await me.mouse.click(480, 640);
await me.getByRole('button', { name: 'History' }).click();
await me.getByRole('button', { name: 'Save version' }).click();
await me.getByTestId('history-notice').waitFor();
await me
  .getByRole('button', { name: /^Saved version/ })
  .first()
  .click();
await me.getByAltText('Preview of the selected version').waitFor();
// Selection and cursors
await priya.keyboard.press('v');
await priya.mouse.click(561, 205);
await priya.mouse.move(735, 292);
await leo.mouse.move(470, 560);
await me.mouse.move(1270, 715);
await me.waitForTimeout(800);
await me.screenshot({ path: process.argv[2] ?? 'docs/screenshot.png' });
await browser.close();

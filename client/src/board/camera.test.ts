import { describe, expect, it } from 'vitest';
import { clampZoom, MAX_ZOOM, MIN_ZOOM, panBy, screenToWorld, worldToScreen, zoomAt } from './camera';

describe('camera', () => {
  const cam = { x: 100, y: 50, zoom: 2 };

  it('converts between screen and world coordinates', () => {
    expect(screenToWorld(cam, { x: 20, y: 10 })).toEqual({ x: 110, y: 55 });
    expect(worldToScreen(cam, { x: 110, y: 55 })).toEqual({ x: 20, y: 10 });
  });

  it('keeps the point under the cursor fixed while zooming', () => {
    const screen = { x: 300, y: 200 };
    const before = screenToWorld(cam, screen);
    const zoomed = zoomAt(cam, screen, 1.5);
    expect(zoomed.zoom).toBe(3);
    const after = screenToWorld(zoomed, screen);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('clamps zoom', () => {
    expect(clampZoom(100)).toBe(MAX_ZOOM);
    expect(clampZoom(0)).toBe(MIN_ZOOM);
    expect(zoomAt(cam, { x: 0, y: 0 }, 1000).zoom).toBe(MAX_ZOOM);
  });

  it('pans by screen pixels, scaled by zoom', () => {
    expect(panBy(cam, 20, -10)).toEqual({ x: 90, y: 55, zoom: 2 });
  });
});

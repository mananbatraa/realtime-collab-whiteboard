import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Shape } from '../board/types';
import type { HistoryApi, VersionInfo } from '../collab/history';
import { HistoryPanel } from './HistoryPanel';

const NOW = 1_790_000_000_000;
const rect: Shape = {
  id: 's1',
  z: 1,
  type: 'rect',
  x: 0,
  y: 0,
  w: 40,
  h: 20,
  stroke: '#111',
  fill: 'transparent',
  strokeWidth: 2,
};
const v = (minutesAgo: number, reason: VersionInfo['reason']): VersionInfo => {
  const createdAt = NOW - minutesAgo * 60_000;
  return { id: `${createdAt}-${reason}`, createdAt, reason, bytes: 10 };
};

function fakeApi(
  overrides: Partial<HistoryApi> = {},
): HistoryApi & { [K in keyof HistoryApi]: ReturnType<typeof vi.fn> } {
  return {
    list: vi.fn(async () => ({ enabled: true, versions: [v(2, 'manual'), v(10, 'auto')] })),
    checkpoint: vi.fn(async (reason: 'manual' | 'restore') => v(0, reason)),
    shapes: vi.fn(async () => [rect]),
    ...overrides,
  } as never;
}

function setup(api = fakeApi(), onRestore = vi.fn()) {
  render(<HistoryPanel api={api} onRestore={onRestore} shapeCount={3} now={() => NOW} />);
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'History' }));
  return { api, onRestore, open };
}

describe('HistoryPanel', () => {
  it('lists versions newest first with labels and times when opened', async () => {
    const { api, open } = setup();
    expect(api.list).not.toHaveBeenCalled();
    open();
    const items = await screen.findAllByRole('button', { name: /Saved version|Autosave/ });
    expect(items.map((b) => b.textContent)).toEqual(['Saved version2 min ago', 'Autosave10 min ago']);
  });

  it('previews a version and restores it after saving a backup', async () => {
    const { api, onRestore, open } = setup();
    open();
    fireEvent.click(await screen.findByRole('button', { name: /Autosave/ }));
    const preview = await screen.findByAltText('Preview of the selected version');
    expect(preview.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    expect(screen.getByText('1 shape')).toBeInTheDocument();
    expect(api.shapes).toHaveBeenCalledWith(v(10, 'auto').id);

    fireEvent.click(screen.getByRole('button', { name: 'Restore this version' }));
    await waitFor(() => expect(onRestore).toHaveBeenCalledWith([rect]));
    expect(api.checkpoint).toHaveBeenCalledWith('restore');
    // The backup is taken before the board changes.
    expect(api.checkpoint.mock.invocationCallOrder[0]).toBeLessThan(onRestore.mock.invocationCallOrder[0]!);
    expect(await screen.findByRole('status')).toHaveTextContent('Undo');
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it('still restores, and says so, when the backup could not be saved', async () => {
    const api = fakeApi({ checkpoint: vi.fn(async () => Promise.reject(new Error('down'))) });
    const { onRestore, open } = setup(api);
    open();
    fireEvent.click(await screen.findByRole('button', { name: /Saved version/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));
    await waitFor(() => expect(onRestore).toHaveBeenCalled());
    expect(await screen.findByRole('status')).toHaveTextContent('no backup');
  });

  it('saves a version on request and refreshes the list', async () => {
    const { api, open } = setup();
    open();
    await screen.findAllByRole('button', { name: /Autosave/ });
    fireEvent.click(screen.getByRole('button', { name: 'Save version' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Version saved');
    expect(api.checkpoint).toHaveBeenCalledWith('manual');
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it('shows an empty version as an empty board', async () => {
    const { open } = setup(fakeApi({ shapes: vi.fn(async () => []) }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: /Autosave/ }));
    expect(await screen.findByText('Empty board')).toBeInTheDocument();
    expect(screen.getByText('0 shapes')).toBeInTheDocument();
  });

  it('reports load errors', async () => {
    const api = fakeApi({
      list: vi.fn(async () => Promise.reject(new Error('offline'))),
    });
    const { open } = setup(api);
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load history');
  });

  it('reports a version that fails to load', async () => {
    const { open } = setup(fakeApi({ shapes: vi.fn(async () => Promise.reject(new Error('gone'))) }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: /Autosave/ }));
    expect(await screen.findByText('Couldn’t load this version')).toBeInTheDocument();
  });

  it('says when history is off and has no empty-state list', async () => {
    const { open } = setup(fakeApi({ list: vi.fn(async () => ({ enabled: false, versions: [] })) }));
    open();
    expect(await screen.findByText(/turned off/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save version' })).toBeNull();
  });

  it('shows only the latest picked version when previews arrive out of order', async () => {
    let resolveSlow!: (s: Shape[]) => void;
    const shapes = vi
      .fn()
      .mockImplementationOnce(() => new Promise<Shape[]>((r) => (resolveSlow = r)))
      .mockImplementationOnce(async () => []);
    const { open } = setup(fakeApi({ shapes }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: /Saved version/ }));
    fireEvent.click(screen.getByRole('button', { name: /Autosave/ }));
    expect(await screen.findByText('Empty board')).toBeInTheDocument();
    await act(async () => resolveSlow([rect]));
    expect(screen.getByText('Empty board')).toBeInTheDocument();
    expect(screen.queryByAltText('Preview of the selected version')).toBeNull();
  });

  it('closes with the close button', async () => {
    const { open } = setup();
    open();
    await screen.findByRole('complementary', { name: 'Version history' });
    fireEvent.click(screen.getByRole('button', { name: 'Close history' }));
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});

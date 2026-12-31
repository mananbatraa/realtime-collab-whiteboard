import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BoxShape, FreehandShape, LineShape, TextShape } from '../board/types';
import { fakeConnection } from '../test/fakeConnection';
import { Whiteboard } from './Whiteboard';

const VIEW_TOKEN = 'view-token-0123456789abcdef';

function setup({
  readOnly = false,
  loadViewToken = () => Promise.resolve(VIEW_TOKEN),
}: { readOnly?: boolean; loadViewToken?: (room: string) => Promise<string> } = {}) {
  const conn = fakeConnection({ readOnly });
  const utils = render(
    <Whiteboard
      connection={conn}
      room={readOnly ? null : 'test-room'}
      identity={{ name: 'Me Myself', color: '#000' }}
      onRename={() => {}}
      loadViewToken={loadViewToken}
    />,
  );
  const canvas = screen.getByTestId('canvas');
  const drag = (from: [number, number], to: [number, number], opts: { shiftKey?: boolean } = {}) => {
    fireEvent.pointerDown(canvas, { button: 0, clientX: from[0], clientY: from[1], pointerId: 1, ...opts });
    fireEvent.pointerMove(canvas, {
      clientX: (from[0] + to[0]) / 2,
      clientY: (from[1] + to[1]) / 2,
      pointerId: 1,
      ...opts,
    });
    fireEvent.pointerMove(canvas, { clientX: to[0], clientY: to[1], pointerId: 1, ...opts });
    fireEvent.pointerUp(canvas, { clientX: to[0], clientY: to[1], pointerId: 1 });
  };
  const key = (k: string, opts: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(window, { key: k, ...opts });
  /** Adds a shape as if it arrived from the document, flushing React updates. */
  const add = (...args: Parameters<typeof conn.board.addShape>) => {
    let id = '';
    act(() => {
      id = conn.board.addShape(...args);
    });
    return id;
  };
  return { conn, board: conn.board, canvas, drag, key, add, ...utils };
}

describe('Whiteboard drawing', () => {
  it('draws a rectangle with the rectangle tool', () => {
    const { board, drag } = setup();
    fireEvent.click(screen.getByRole('button', { name: /Rectangle/ }));
    drag([10, 20], [110, 70]);
    expect(board.getShapes()).toHaveLength(1);
    expect(board.getShapes()[0]).toMatchObject({
      type: 'rect',
      x: 10,
      y: 20,
      w: 100,
      h: 50,
    } satisfies Partial<BoxShape>);
    expect(screen.getByTestId('shape-count')).toHaveTextContent('1 shape');
    // The new shape is selected.
    expect(screen.getAllByTestId('selection')).toHaveLength(1);
  });

  it('treats a tiny drag as a click and creates nothing', () => {
    const { board, canvas, key } = setup();
    key('r');
    fireEvent.pointerDown(canvas, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(canvas, { clientX: 11, clientY: 11 });
    fireEvent.pointerUp(canvas, {});
    expect(board.getShapes()).toHaveLength(0);
  });

  it('draws lines, arrows and ellipses selected by keyboard shortcut', () => {
    const { board, drag, key } = setup();
    key('l');
    drag([0, 0], [50, 50]);
    key('a');
    drag([0, 100], [80, 100]);
    key('o');
    drag([200, 200], [260, 240]);
    expect(board.getShapes().map((s) => s.type)).toEqual(['line', 'arrow', 'ellipse']);
    expect(board.getShapes()[0]).toMatchObject({ x1: 0, y1: 0, x2: 50, y2: 50 } satisfies Partial<LineShape>);
  });

  it('draws a freehand stroke and simplifies it on release', () => {
    const { board, canvas, key } = setup();
    key('p');
    fireEvent.pointerDown(canvas, { button: 0, clientX: 0, clientY: 0 });
    for (let x = 1; x <= 20; x++) fireEvent.pointerMove(canvas, { clientX: x, clientY: 0 });
    fireEvent.pointerUp(canvas, {});
    const stroke = board.getShapes()[0] as FreehandShape;
    expect(stroke.type).toBe('freehand');
    expect(stroke.points).toEqual([0, 0, 20, 0]); // collinear points dropped
  });

  it('applies the chosen style to new shapes', () => {
    const { board, drag, key } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Stroke #e03131' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fill #a5d8ff' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stroke width 8' }));
    key('r');
    drag([0, 0], [40, 40]);
    expect(board.getShapes()[0]).toMatchObject({ stroke: '#e03131', fill: '#a5d8ff', strokeWidth: 8 });
  });

  it('adds a text shape with the text tool', () => {
    const { board, canvas, key } = setup();
    key('t');
    fireEvent.pointerDown(canvas, { button: 0, clientX: 30, clientY: 40 });
    const editor = screen.getByRole('textbox', { name: 'Text' });
    fireEvent.change(editor, { target: { value: 'Sprint goals' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(board.getShapes()[0]).toMatchObject({
      type: 'text',
      x: 30,
      y: 40,
      text: 'Sprint goals',
    } satisfies Partial<TextShape>);
    expect(screen.queryByRole('textbox', { name: 'Text' })).toBeNull();
  });

  it('discards an empty text and cancels with Escape', () => {
    const { board, canvas, key } = setup();
    key('t');
    fireEvent.pointerDown(canvas, { button: 0, clientX: 30, clientY: 40 });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Text' }), { key: 'Enter' });
    fireEvent.pointerDown(canvas, { button: 0, clientX: 30, clientY: 40 });
    const editor = screen.getByRole('textbox', { name: 'Text' });
    fireEvent.change(editor, { target: { value: 'nope' } });
    fireEvent.keyDown(editor, { key: 'Escape' });
    expect(board.getShapes()).toHaveLength(0);
  });

  it('edits existing text on double-click and deletes it when emptied', () => {
    const { board, canvas, add } = setup();
    const id = add({
      type: 'text',
      x: 0,
      y: 0,
      text: 'old',
      fontSize: 20,
      stroke: '#000',
      fill: 'transparent',
      strokeWidth: 2,
    });
    fireEvent.doubleClick(canvas, { clientX: 5, clientY: 5 });
    const editor = screen.getByRole('textbox', { name: 'Text' });
    expect(editor).toHaveValue('old');
    fireEvent.change(editor, { target: { value: 'new' } });
    fireEvent.blur(editor);
    expect((board.getShape(id) as TextShape).text).toBe('new');

    fireEvent.doubleClick(canvas, { clientX: 5, clientY: 5 });
    fireEvent.change(screen.getByRole('textbox', { name: 'Text' }), { target: { value: '' } });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Text' }), { key: 'Enter' });
    expect(board.getShape(id)).toBeNull();
  });
});

describe('Whiteboard selection and editing', () => {
  const filled = { stroke: '#000', fill: '#ccc', strokeWidth: 2 };

  it('selects with a click and moves the selection by dragging', () => {
    const { board, drag, add } = setup();
    const id = add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, ...filled });
    drag([10, 10], [40, 30]);
    expect(board.getShape(id)).toMatchObject({ x: 30, y: 20 });
    // The whole drag is one undo step.
    act(() => board.undo());
    expect(board.getShape(id)).toMatchObject({ x: 0, y: 0 });
  });

  describe('snapping while moving', () => {
    const press = (canvas: HTMLElement, x: number, y: number) =>
      fireEvent.pointerDown(canvas, { button: 0, clientX: x, clientY: y, pointerId: 1 });
    const moveTo = (canvas: HTMLElement, x: number, y: number, altKey = false) =>
      fireEvent.pointerMove(canvas, { clientX: x, clientY: y, pointerId: 1, altKey });
    const release = (canvas: HTMLElement) => fireEvent.pointerUp(canvas, { pointerId: 1 });

    it('pulls the dragged shape onto a neighbour and shows a guide until release', () => {
      const { board, canvas, add } = setup();
      const id = add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, ...filled });
      add({ type: 'rect', x: 200, y: 300, w: 80, h: 40, ...filled });
      press(canvas, 10, 10);
      // Left edge would land at 197: three pixels from the neighbour's left edge.
      moveTo(canvas, 207, 110);
      expect(board.getShape(id)).toMatchObject({ x: 200, y: 100 });
      const guides = screen.getAllByTestId('snap-guide');
      expect(guides).toHaveLength(1);
      expect(guides[0]).toHaveAttribute('x1', '200');
      expect(guides[0]).toHaveAttribute('y2', '340');
      // Out of range again: the shape follows the pointer and the guide goes.
      moveTo(canvas, 350, 110);
      expect(board.getShape(id)).toMatchObject({ x: 340, y: 100 });
      expect(screen.queryAllByTestId('snap-guide')).toHaveLength(0);
      moveTo(canvas, 209, 112);
      expect(board.getShape(id)).toMatchObject({ x: 200, y: 102 });
      release(canvas);
      expect(screen.queryAllByTestId('snap-guide')).toHaveLength(0);
      // Still one undo step for the whole drag.
      act(() => board.undo());
      expect(board.getShape(id)).toMatchObject({ x: 0, y: 0 });
    });

    it('aligns centres on both axes', () => {
      const { board, canvas, add } = setup();
      const id = add({ type: 'rect', x: 0, y: 0, w: 20, h: 20, ...filled });
      add({ type: 'ellipse', x: 100, y: 100, w: 100, h: 100, ...filled });
      press(canvas, 10, 10);
      // Centre would land at (148, 152); the ellipse's centre is (150, 150).
      moveTo(canvas, 148, 152);
      expect(board.getShape(id)).toMatchObject({ x: 140, y: 140 });
      expect(screen.getAllByTestId('snap-guide')).toHaveLength(2);
      release(canvas);
    });

    it('moves a multi-selection by its combined bounds', () => {
      const { board, canvas, drag, add } = setup();
      const a = add({ type: 'rect', x: 0, y: 0, w: 20, h: 20, ...filled });
      const b = add({ type: 'rect', x: 40, y: 0, w: 20, h: 20, ...filled });
      add({ type: 'rect', x: 300, y: 400, w: 30, h: 30, ...filled });
      drag([-10, -10], [70, 30]); // marquee both
      press(canvas, 10, 10);
      // The group's right edge (60) would land at 328; the neighbour's right edge is 330.
      moveTo(canvas, 278, 10);
      release(canvas);
      expect(board.getShape(a)).toMatchObject({ x: 270, y: 0 });
      expect(board.getShape(b)).toMatchObject({ x: 310, y: 0 });
    });

    it('holding Alt moves freely', () => {
      const { board, canvas, add } = setup();
      const id = add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, ...filled });
      add({ type: 'rect', x: 200, y: 300, w: 80, h: 40, ...filled });
      press(canvas, 10, 10);
      moveTo(canvas, 207, 110, true);
      expect(board.getShape(id)).toMatchObject({ x: 197, y: 100 });
      expect(screen.queryAllByTestId('snap-guide')).toHaveLength(0);
      release(canvas);
    });

    it('snaps to equal spacing in a row and draws the matching gaps until release', () => {
      const { board, canvas, add } = setup();
      add({ type: 'rect', x: 100, y: 0, w: 40, h: 50, ...filled });
      add({ type: 'rect', x: 200, y: 0, w: 40, h: 50, ...filled });
      const id = add({ type: 'rect', x: 0, y: 300, w: 50, h: 50, ...filled });
      press(canvas, 10, 310);
      // Left edge would land at 297; one 60-unit gap past the second shape is 300.
      moveTo(canvas, 307, 10);
      expect(board.getShape(id)).toMatchObject({ x: 300, y: 0 });
      const gaps = screen.getAllByTestId('spacing-guide');
      expect(gaps).toHaveLength(2);
      // Each gap is a line across it plus a tick at both ends.
      const [across] = gaps[1]!.querySelectorAll('line');
      expect(across).toHaveAttribute('x1', '240');
      expect(across).toHaveAttribute('x2', '300');
      expect(across).toHaveAttribute('y1', '25');
      // Alt moves freely and drops the guides.
      moveTo(canvas, 307, 10, true);
      expect(board.getShape(id)).toMatchObject({ x: 297, y: 0 });
      expect(screen.queryAllByTestId('spacing-guide')).toHaveLength(0);
      moveTo(canvas, 307, 10);
      expect(screen.getAllByTestId('spacing-guide')).toHaveLength(2);
      release(canvas);
      expect(screen.queryAllByTestId('spacing-guide')).toHaveLength(0);
      act(() => board.undo());
      expect(board.getShape(id)).toMatchObject({ x: 0, y: 300 });
    });

    it('snaps by screen pixels, so the reach shrinks when zoomed in', () => {
      const { board, canvas, add } = setup();
      const id = add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, ...filled });
      add({ type: 'rect', x: 200, y: 300, w: 80, h: 40, ...filled });
      // Zoom in 2x about the origin (ctrl+wheel).
      fireEvent.wheel(canvas, { deltaY: -100 * Math.LN2, ctrlKey: true, clientX: 0, clientY: 0 });
      press(canvas, 20, 20); // board (10, 10)
      // 4 board units from the neighbour's edge is 8 screen pixels: out of reach.
      moveTo(canvas, 2 * (10 + 196), 20);
      expect((board.getShape(id) as BoxShape).x).toBeCloseTo(196);
      // 2 board units is 4 screen pixels: snaps.
      moveTo(canvas, 2 * (10 + 198), 20);
      expect((board.getShape(id) as BoxShape).x).toBeCloseTo(200);
      release(canvas);
    });
  });

  it('selects with a marquee and deletes with the Delete key', () => {
    const { board, drag, key, add } = setup();
    add({ type: 'rect', x: 0, y: 0, w: 20, h: 20, ...filled });
    add({ type: 'rect', x: 30, y: 0, w: 20, h: 20, ...filled });
    const outside = add({ type: 'rect', x: 500, y: 500, w: 20, h: 20, ...filled });
    drag([-20, -20], [60, 30]);
    expect(screen.getAllByTestId('selection')).toHaveLength(2);
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    key('Delete');
    expect(board.getShapes().map((s) => s.id)).toEqual([outside]);
  });

  it('shift-click toggles shapes in and out of the selection', () => {
    const { canvas, add } = setup();
    add({ type: 'rect', x: 0, y: 0, w: 20, h: 20, ...filled });
    add({ type: 'rect', x: 100, y: 0, w: 20, h: 20, ...filled });
    const click = (x: number, shiftKey = false) => {
      fireEvent.pointerDown(canvas, { button: 0, clientX: x, clientY: 10, shiftKey });
      fireEvent.pointerUp(canvas, {});
    };
    click(10);
    click(110, true);
    expect(screen.getAllByTestId('selection')).toHaveLength(2);
    click(10, true);
    expect(screen.getAllByTestId('selection')).toHaveLength(1);
    click(300); // empty space clears
    expect(screen.queryAllByTestId('selection')).toHaveLength(0);
  });

  it('restyles, duplicates and reorders the selection', () => {
    const { board, key, canvas, add } = setup();
    const a = add({ type: 'rect', x: 0, y: 0, w: 20, h: 20, ...filled });
    const b = add({ type: 'rect', x: 15, y: 15, w: 20, h: 20, ...filled });
    fireEvent.pointerDown(canvas, { button: 0, clientX: 2, clientY: 2 });
    fireEvent.pointerUp(canvas, {});
    fireEvent.click(screen.getByRole('button', { name: 'Stroke #2f9e44' }));
    expect(board.getShape(a)).toMatchObject({ stroke: '#2f9e44' });
    expect(board.getShape(b)).toMatchObject({ stroke: '#000' });

    fireEvent.click(screen.getByRole('button', { name: 'Front' }));
    expect(board.getShapes().at(-1)!.id).toBe(a);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(board.getShapes()[0]!.id).toBe(a);

    key('d', { ctrlKey: true });
    expect(board.getShapes()).toHaveLength(3);
    key('a', { ctrlKey: true });
    expect(screen.getByText('3 selected')).toBeInTheDocument();
    key('Escape');
    expect(screen.queryByText(/selected/)).toBeNull();
  });

  it('erases shapes under the eraser', () => {
    const { board, drag, key, add } = setup();
    add({ type: 'rect', x: 0, y: 0, w: 20, h: 20, ...filled });
    add({ type: 'rect', x: 100, y: 0, w: 20, h: 20, ...filled });
    key('e');
    drag([10, 10], [110, 10]);
    expect(board.getShapes()).toHaveLength(0);
    act(() => board.undo()); // one stroke of the eraser = one undo step
    expect(board.getShapes()).toHaveLength(2);
  });
});

describe('Whiteboard undo, view and presence', () => {
  it('undoes and redoes with buttons and shortcuts', () => {
    const { board, drag, key } = setup();
    key('r');
    drag([0, 0], [30, 30]);
    const undo = screen.getByRole('button', { name: 'Undo' });
    const redo = screen.getByRole('button', { name: 'Redo' });
    expect(undo).toBeEnabled();
    expect(redo).toBeDisabled();
    fireEvent.click(undo);
    expect(board.getShapes()).toHaveLength(0);
    expect(redo).toBeEnabled();
    key('z', { ctrlKey: true, shiftKey: true });
    expect(board.getShapes()).toHaveLength(1);
    key('z', { metaKey: true });
    expect(board.getShapes()).toHaveLength(0);
    key('y', { ctrlKey: true });
    expect(board.getShapes()).toHaveLength(1);
  });

  it('ignores tool shortcuts while typing in an input', () => {
    setup();
    const input = screen.getByRole('textbox', { name: 'Your name' });
    fireEvent.keyDown(input, { key: 'r' });
    expect(screen.getByRole('button', { name: /Select/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('pans with the hand tool and zooms with the controls', () => {
    const { board, drag, key, add } = setup();
    const id = add({ type: 'rect', x: 0, y: 0, w: 20, h: 20, stroke: '#000', fill: '#ccc', strokeWidth: 2 });
    key('h');
    drag([100, 100], [150, 120]);
    expect(board.getShape(id)).toMatchObject({ x: 0, y: 0 }); // panning never edits shapes
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByRole('button', { name: 'Zoom to fit' })).toHaveTextContent('120%');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(screen.getByRole('button', { name: 'Zoom to fit' })).toHaveTextContent('100%');
  });

  it('publishes cursor and selection through awareness', () => {
    const { conn, canvas, add } = setup();
    add({ type: 'rect', x: 0, y: 0, w: 20, h: 20, stroke: '#000', fill: '#ccc', strokeWidth: 2 }, 'shape-1');
    fireEvent.pointerMove(canvas, { clientX: 42, clientY: 24 });
    expect(conn.awareness.getLocalState()?.cursor).toEqual({ x: 42, y: 24 });
    fireEvent.pointerDown(canvas, { button: 0, clientX: 5, clientY: 5 });
    fireEvent.pointerUp(canvas, {});
    expect(conn.awareness.getLocalState()?.selection).toEqual(['shape-1']);
    expect(conn.awareness.getLocalState()?.user).toEqual({ name: 'Me Myself', color: '#000' });
  });

  it('shows remote cursors, avatars and selections', () => {
    const { conn, add } = setup();
    add({ type: 'rect', x: 0, y: 0, w: 20, h: 20, stroke: '#000', fill: '#ccc', strokeWidth: 2 }, 'shared');
    act(() => {
      conn.awareness.getStates().set(999, {
        user: { name: 'Grace Hopper', color: '#e03131' },
        cursor: { x: 10, y: 10 },
        selection: ['shared'],
      });
      conn.awareness.emit('change', [{ added: [999], updated: [], removed: [] }, 'remote']);
    });
    expect(screen.getByTestId('peer-cursor')).toHaveTextContent('Grace Hopper');
    expect(screen.getByTestId('peer-avatar')).toHaveTextContent('GH');
    expect(screen.getAllByTestId('peer-selection')).toHaveLength(1);
  });

  it('picks a free colour when an earlier peer already uses mine', () => {
    const { conn } = setup();
    expect(conn.awareness.getLocalState()?.user.color).toBe('#000');
    act(() => {
      conn.awareness.getStates().set(0, { user: { name: 'Early Bird', color: '#000' }, cursor: null, selection: [] });
      conn.awareness.emit('change', [{ added: [0], updated: [], removed: [] }, 'remote']);
    });
    const mine = conn.awareness.getLocalState()?.user.color;
    expect(mine).not.toBe('#000');
    expect(screen.getByTitle('Me Myself (you)')).toHaveStyle({ background: mine });
  });

  it('drops selected shapes that a peer deletes', () => {
    const { board, canvas, add } = setup();
    const id = add({ type: 'rect', x: 0, y: 0, w: 20, h: 20, stroke: '#000', fill: '#ccc', strokeWidth: 2 });
    fireEvent.pointerDown(canvas, { button: 0, clientX: 5, clientY: 5 });
    fireEvent.pointerUp(canvas, {});
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    act(() => board.doc.transact(() => board.shapes.delete(id), 'remote-peer'));
    expect(screen.queryByText(/selected/)).toBeNull();
  });

  it('shows the connection status', () => {
    const { conn } = setup();
    expect(screen.getByTestId('connection-status')).toHaveTextContent('Live');
    act(() => conn.emit('status', { status: 'disconnected' }));
    expect(screen.getByTestId('connection-status')).toHaveTextContent('Offline');
    act(() => conn.emit('status', { status: 'connecting' }));
    expect(screen.getByTestId('connection-status')).toHaveTextContent('Connecting');
  });
});

describe('Whiteboard resize handles', () => {
  const filled = { stroke: '#000', fill: '#ccc', strokeWidth: 2 };
  const click = (canvas: HTMLElement, x: number, y: number) => {
    fireEvent.pointerDown(canvas, { button: 0, clientX: x, clientY: y });
    fireEvent.pointerUp(canvas, { clientX: x, clientY: y });
  };

  it('shows corner handles for a single selected box and resizes it as one undo step', () => {
    const { board, canvas, drag, add } = setup();
    const id = add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, ...filled });
    expect(screen.queryByTestId('resize-handle-se')).toBeNull();
    click(canvas, 25, 25);
    expect(screen.getAllByTestId(/^resize-handle-/)).toHaveLength(4);
    drag([50, 50], [100, 80]);
    expect(board.getShape(id)).toMatchObject({ x: 0, y: 0, w: 100, h: 80 } satisfies Partial<BoxShape>);
    act(() => board.undo());
    expect(board.getShape(id)).toMatchObject({ w: 50, h: 50 });
  });

  it('locks the aspect ratio while Shift is held', () => {
    const { board, canvas, drag, add } = setup();
    const id = add({ type: 'rect', x: 0, y: 0, w: 50, h: 25, ...filled });
    click(canvas, 25, 10);
    drag([50, 25], [150, 30], { shiftKey: true });
    expect(board.getShape(id)).toMatchObject({ w: 150, h: 75 });
  });

  it('drags a line endpoint', () => {
    const { board, canvas, drag, add } = setup();
    const id = add({ type: 'line', x1: 0, y1: 0, x2: 100, y2: 0, ...filled });
    click(canvas, 50, 0);
    expect(screen.getAllByTestId(/^resize-handle-/).map((h) => h.dataset.testid)).toEqual([
      'resize-handle-start',
      'resize-handle-end',
    ]);
    drag([100, 0], [60, 70]);
    expect(board.getShape(id)).toMatchObject({ x1: 0, y1: 0, x2: 60, y2: 70 } satisfies Partial<LineShape>);
  });

  it('shows the resize cursor over a handle', () => {
    const { canvas, add } = setup();
    add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, ...filled });
    click(canvas, 25, 25);
    fireEvent.pointerMove(canvas, { clientX: 51, clientY: 1 });
    expect(canvas.style.cursor).toBe('nesw-resize');
    fireEvent.pointerMove(canvas, { clientX: 25, clientY: 25 });
    expect(canvas.style.cursor).toBe('default');
  });

  it('hides handles for multi-selection and other tools', () => {
    const { canvas, key, add } = setup();
    add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, ...filled });
    add({ type: 'rect', x: 100, y: 0, w: 50, h: 50, ...filled });
    click(canvas, 25, 25);
    expect(screen.getAllByTestId(/^resize-handle-/)).toHaveLength(4);
    key('r');
    expect(screen.queryAllByTestId(/^resize-handle-/)).toHaveLength(0);
    key('v');
    key('a', { ctrlKey: true });
    expect(screen.getAllByTestId('selection')).toHaveLength(2);
    expect(screen.queryAllByTestId(/^resize-handle-/)).toHaveLength(0);
  });
});

describe('Whiteboard snapping while resizing', () => {
  const filled = { stroke: '#000', fill: '#ccc', strokeWidth: 2 };
  const pointer = (x: number, y: number, opts: { shiftKey?: boolean; altKey?: boolean } = {}) => ({
    button: 0,
    clientX: x,
    clientY: y,
    pointerId: 1,
    ...opts,
  });
  const click = (canvas: HTMLElement, x: number, y: number) => {
    fireEvent.pointerDown(canvas, pointer(x, y));
    fireEvent.pointerUp(canvas, pointer(x, y));
  };

  it('pulls the dragged corner onto a neighbour, shows guides and clears them on release', () => {
    const { board, canvas, add } = setup();
    const id = add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, ...filled });
    add({ type: 'rect', x: 200, y: 100, w: 80, h: 60, ...filled });
    click(canvas, 25, 25);
    fireEvent.pointerDown(canvas, pointer(50, 50));
    // Corner would land at (196, 103): within 6px of the neighbour's left edge and top.
    fireEvent.pointerMove(canvas, pointer(196, 103));
    expect(board.getShape(id)).toMatchObject({ x: 0, y: 0, w: 200, h: 100 });
    const guides = screen.getAllByTestId('snap-guide');
    expect(
      guides.map((g) => [g.getAttribute('x1'), g.getAttribute('y1'), g.getAttribute('x2'), g.getAttribute('y2')]),
    ).toEqual([
      ['200', '0', '200', '160'],
      ['0', '100', '280', '100'],
    ]);
    fireEvent.pointerMove(canvas, pointer(150, 70));
    expect(board.getShape(id)).toMatchObject({ w: 150, h: 70 });
    expect(screen.queryAllByTestId('snap-guide')).toHaveLength(0);
    fireEvent.pointerMove(canvas, pointer(203, 140));
    fireEvent.pointerUp(canvas, pointer(203, 140));
    expect(board.getShape(id)).toMatchObject({ w: 200, h: 140 });
    expect(screen.queryAllByTestId('snap-guide')).toHaveLength(0);
    // Still one undo step.
    act(() => board.undo());
    expect(board.getShape(id)).toMatchObject({ w: 50, h: 50 });
  });

  it('keeps the aspect ratio with Shift while the closer edge snaps', () => {
    const { board, canvas, add } = setup();
    const id = add({ type: 'rect', x: 0, y: 0, w: 100, h: 50, ...filled });
    add({ type: 'rect', x: 300, y: 103, w: 20, h: 20, ...filled });
    click(canvas, 50, 25);
    fireEvent.pointerDown(canvas, pointer(100, 50, { shiftKey: true }));
    // Scale 2 would put the bottom at 100; the neighbour's top is 103.
    fireEvent.pointerMove(canvas, pointer(150, 100, { shiftKey: true }));
    fireEvent.pointerUp(canvas, pointer(150, 100));
    const shape = board.getShape(id) as BoxShape;
    expect(shape.h).toBeCloseTo(103);
    expect(shape.w).toBeCloseTo(206);
  });

  it('resizes freely while Alt is held', () => {
    const { board, canvas, add } = setup();
    const id = add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, ...filled });
    add({ type: 'rect', x: 200, y: 100, w: 80, h: 60, ...filled });
    click(canvas, 25, 25);
    fireEvent.pointerDown(canvas, pointer(50, 50));
    fireEvent.pointerMove(canvas, pointer(196, 103, { altKey: true }));
    expect(board.getShape(id)).toMatchObject({ w: 196, h: 103 });
    expect(screen.queryAllByTestId('snap-guide')).toHaveLength(0);
    fireEvent.pointerUp(canvas, pointer(196, 103));
  });

  it('snaps a line endpoint to a corner, but not while Shift locks the angle', () => {
    const { board, canvas, add } = setup();
    const id = add({ type: 'line', x1: 0, y1: 0, x2: 100, y2: 0, ...filled });
    add({ type: 'rect', x: 200, y: 100, w: 80, h: 60, ...filled });
    click(canvas, 50, 0);
    fireEvent.pointerDown(canvas, pointer(100, 0));
    fireEvent.pointerMove(canvas, pointer(197, 104));
    expect(board.getShape(id)).toMatchObject({ x2: 200, y2: 100 } satisfies Partial<LineShape>);
    expect(screen.getAllByTestId('snap-guide')).toHaveLength(2);
    fireEvent.pointerMove(canvas, pointer(197, 104, { shiftKey: true }));
    const line = board.getShape(id) as LineShape;
    // 45 degrees, not pulled onto the neighbour.
    expect(line.x2).toBeCloseTo(line.y2);
    fireEvent.pointerUp(canvas, pointer(197, 104));
  });

  it('snaps a group resize by its combined bounds', () => {
    const { board, canvas, add, key } = setup();
    const a = add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, ...filled });
    const b = add({ type: 'rect', x: 100, y: 0, w: 50, h: 50, ...filled });
    key('a', { ctrlKey: true });
    // Select only the two; the neighbour comes after.
    add({ type: 'rect', x: 300, y: 400, w: 30, h: 30, ...filled });
    fireEvent.pointerDown(canvas, pointer(150, 50));
    // Right edge would land at 297; the neighbour's left edge is 300.
    fireEvent.pointerMove(canvas, pointer(297, 100));
    expect(screen.getAllByTestId('snap-guide')).toHaveLength(1);
    fireEvent.pointerUp(canvas, pointer(297, 100));
    expect(board.getShape(a)).toMatchObject({ x: 0, w: 100 });
    expect(board.getShape(b)).toMatchObject({ x: 200, w: 100 });
  });

  it('does not snap a rotated shape, whose edges are not axis-aligned', () => {
    const { board, canvas, add } = setup();
    const id = add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, rotation: Math.PI / 2, ...filled });
    add({ type: 'rect', x: 200, y: 100, w: 80, h: 60, ...filled });
    click(canvas, 25, 25);
    // A quarter turn about the centre: the se corner handle is drawn at (0, 50).
    fireEvent.pointerDown(canvas, pointer(0, 50));
    fireEvent.pointerMove(canvas, pointer(-1, 103));
    expect(screen.queryAllByTestId('snap-guide')).toHaveLength(0);
    fireEvent.pointerUp(canvas, pointer(-1, 103));
    expect((board.getShape(id) as BoxShape).w).not.toBe(50);
  });
});

describe('Whiteboard rotation and group handles', () => {
  const filled = { stroke: '#000', fill: '#ccc', strokeWidth: 2 };
  const click = (canvas: HTMLElement, x: number, y: number) => {
    fireEvent.pointerDown(canvas, { button: 0, clientX: x, clientY: y });
    fireEvent.pointerUp(canvas, { clientX: x, clientY: y });
  };

  it('rotates a single shape with its rotation handle as one undo step', () => {
    const { board, canvas, drag, add } = setup();
    const id = add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, ...filled });
    click(canvas, 25, 25);
    expect(screen.getByTestId('rotate-handle')).toBeInTheDocument();
    // The handle sits 24px above the top edge; sweep it a quarter turn round the centre.
    fireEvent.pointerMove(canvas, { clientX: 25, clientY: -24 });
    expect(canvas.style.cursor).toBe('grab');
    drag([25, -24], [75, 25]);
    const turned = board.getShape(id) as BoxShape;
    expect(turned.rotation).toBeCloseTo(Math.PI / 2);
    expect(turned).toMatchObject({ x: 0, y: 0, w: 50, h: 50 });
    expect(document.querySelector(`[data-shape-id="${id}"]`)!.getAttribute('transform')).toBe('rotate(90 25 25)');
    act(() => board.undo());
    expect(board.getShape(id)).not.toHaveProperty('rotation');
  });

  it('snaps rotation to 15 degree steps while Shift is held', () => {
    const { board, canvas, drag, add } = setup();
    const id = add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, ...filled });
    click(canvas, 25, 25);
    // About 40 degrees clockwise from straight up.
    drag([25, -24], [25 + 49 * Math.sin(0.7), 25 - 49 * Math.cos(0.7)], { shiftKey: true });
    expect((board.getShape(id) as BoxShape).rotation).toBeCloseTo((45 * Math.PI) / 180);
  });

  it('selects and resizes a rotated shape by its turned handles', () => {
    const { board, canvas, drag, add } = setup();
    const id = add({ type: 'rect', x: 0, y: 0, w: 100, h: 50, ...filled, rotation: Math.PI / 2 });
    // Only inside the turned box.
    click(canvas, 50, 70);
    expect(screen.getAllByTestId('selection')).toHaveLength(1);
    // The se corner is at (25, 75) on screen.
    drag([25, 75], [25, 105]);
    const resized = board.getShape(id) as BoxShape;
    expect(resized.w).toBeCloseTo(130);
    expect(resized.h).toBeCloseTo(50);
    expect(resized.rotation).toBeCloseTo(Math.PI / 2);
  });

  it('gives lines endpoint handles but no rotation handle', () => {
    const { canvas, add } = setup();
    add({ type: 'line', x1: 0, y1: 0, x2: 100, y2: 0, ...filled });
    click(canvas, 50, 0);
    expect(screen.queryByTestId('rotate-handle')).toBeNull();
  });

  it('resizes a multi-selection as a group, in one undo step', () => {
    const { board, canvas, drag, key, add } = setup();
    const a = add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, ...filled });
    const b = add({ type: 'rect', x: 100, y: 0, w: 50, h: 50, ...filled });
    key('a', { ctrlKey: true });
    expect(screen.getByTestId('group-selection')).toBeInTheDocument();
    expect(screen.getAllByTestId(/^group-handle-/)).toHaveLength(4);
    expect(screen.getByTestId('group-rotate-handle')).toBeInTheDocument();
    fireEvent.pointerMove(canvas, { clientX: 150, clientY: 50 });
    expect(canvas.style.cursor).toBe('nwse-resize');
    drag([150, 50], [300, 100]);
    expect(board.getShape(a)).toMatchObject({ x: 0, y: 0, w: 100, h: 100 });
    expect(board.getShape(b)).toMatchObject({ x: 200, y: 0, w: 100, h: 100 });
    act(() => board.undo());
    expect(board.getShape(b)).toMatchObject({ x: 100, w: 50 });
  });

  it('rotates a multi-selection around its centre', () => {
    const { board, drag, key, add } = setup();
    const a = add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, ...filled });
    const l = add({ type: 'line', x1: 100, y1: 25, x2: 150, y2: 25, ...filled });
    key('a', { ctrlKey: true });
    // Group centre (75, 25); rotation handle 24px above the top edge at y = 0.
    drag([75, -24], [75, 74]);
    const turned = board.getShape(a) as BoxShape;
    expect(turned.rotation).toBeCloseTo(Math.PI);
    expect(turned.x).toBeCloseTo(100);
    const line = board.getShape(l) as LineShape;
    expect(line.x1).toBeCloseTo(50);
    expect(line.x2).toBeCloseTo(0);
    // The group frame is back to fitting the shapes once the drag ends.
    expect(screen.getByTestId('group-selection').closest('g')!.getAttribute('transform')).toBeNull();
  });

  it('hides group handles with another tool', () => {
    const { key, add } = setup();
    add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, ...filled });
    add({ type: 'rect', x: 100, y: 0, w: 50, h: 50, ...filled });
    key('a', { ctrlKey: true });
    key('r');
    expect(screen.queryByTestId('group-selection')).toBeNull();
  });
});

describe('Whiteboard export', () => {
  afterEach(() => vi.restoreAllMocks());

  function captureDownloads() {
    const blobs: Blob[] = [];
    const names: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      blobs.push(b as Blob);
      return 'blob:test';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    return { blobs, names };
  }

  it('is disabled on an empty board', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled();
  });

  it('downloads the whole board as SVG', async () => {
    const { add } = setup();
    add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, stroke: '#000', fill: '#ccc', strokeWidth: 2 });
    add({
      type: 'text',
      x: 0,
      y: 80,
      text: 'Q4 plan',
      fontSize: 20,
      stroke: '#000',
      fill: 'transparent',
      strokeWidth: 2,
    });
    const { blobs, names } = captureDownloads();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(screen.getByRole('menu', { name: 'Export board' })).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: 'SVG vector' })));
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^whiteboard-test-room-\d{4}-\d{2}-\d{2}\.svg$/);
    expect(blobs[0]!.type).toBe('image/svg+xml');
    const svg = await blobs[0]!.text();
    expect(svg).toContain('<rect');
    expect(svg).toContain('Q4 plan');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('exports only the selection when shapes are selected', async () => {
    const { canvas, add } = setup();
    add({ type: 'rect', x: 0, y: 0, w: 50, h: 50, stroke: '#000', fill: '#ccc', strokeWidth: 2 });
    add({ type: 'ellipse', x: 200, y: 0, w: 50, h: 50, stroke: '#000', fill: '#ccc', strokeWidth: 2 });
    fireEvent.pointerDown(canvas, { button: 0, clientX: 225, clientY: 25 });
    fireEvent.pointerUp(canvas, {});
    const { blobs } = captureDownloads();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(screen.getByRole('menu', { name: 'Export selection (1)' })).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: 'SVG vector' })));
    const svg = await blobs[0]!.text();
    expect(svg).toContain('<ellipse');
    expect(svg).not.toContain('rx="4"');
  });
});

/** A minimal DataTransfer for clipboard events in jsdom. */
function clipboardData(initial = '') {
  const store = new Map<string, string>([['text/plain', initial]]);
  return {
    store,
    setData: (type: string, value: string) => void store.set(type, value),
    getData: (type: string) => store.get(type) ?? '',
  };
}

const rect = { type: 'rect', x: 0, y: 0, w: 50, h: 50, stroke: '#000', fill: '#ccc', strokeWidth: 2 } as const;

describe('Whiteboard clipboard', () => {
  it('copies the selection as whiteboard JSON and pastes a copy at the pointer', () => {
    const { board, canvas, add, key } = setup();
    add(rect);
    key('a', { ctrlKey: true });
    const data = clipboardData();
    fireEvent.copy(document, { clipboardData: data });
    expect(JSON.parse(data.store.get('text/plain')!)).toMatchObject({ kind: 'whiteboard/shapes', version: 1 });

    fireEvent.pointerMove(canvas, { clientX: 300, clientY: 200 });
    fireEvent.paste(document, { clipboardData: clipboardData(data.store.get('text/plain')) });
    const shapes = board.getShapes();
    expect(shapes).toHaveLength(2);
    expect(shapes[1]).toMatchObject({ type: 'rect', x: 275, y: 175, w: 50, h: 50 });
    // The pasted copy becomes the selection.
    expect(screen.getAllByTestId('selection')).toHaveLength(1);
    board.undo();
    expect(board.getShapes()).toHaveLength(1);
  });

  it('offsets repeated pastes when the pointer is off the canvas', () => {
    const { board, add, key } = setup();
    add(rect);
    key('a', { ctrlKey: true });
    const data = clipboardData();
    fireEvent.copy(document, { clipboardData: data });
    const text = data.store.get('text/plain')!;
    fireEvent.paste(document, { clipboardData: clipboardData(text) });
    fireEvent.paste(document, { clipboardData: clipboardData(text) });
    expect(board.getShapes().map((s) => (s as { x: number }).x)).toEqual([0, 16, 32]);
  });

  it('cuts: copies, then deletes the selection', () => {
    const { board, add, key } = setup();
    add(rect);
    key('a', { ctrlKey: true });
    const data = clipboardData();
    fireEvent.cut(document, { clipboardData: data });
    expect(board.getShapes()).toHaveLength(0);
    expect(data.store.get('text/plain')).toContain('whiteboard/shapes');
  });

  it('leaves ordinary text pastes and text fields alone', () => {
    const { board, add, key } = setup();
    add(rect);
    fireEvent.paste(document, { clipboardData: clipboardData('just some text') });
    expect(board.getShapes()).toHaveLength(1);

    key('a', { ctrlKey: true });
    const data = clipboardData('untouched');
    fireEvent.copy(screen.getByRole('textbox', { name: 'Your name' }), { clipboardData: data });
    expect(data.store.get('text/plain')).toBe('untouched');
  });

  it('does nothing on copy with an empty selection', () => {
    const { add } = setup();
    add(rect);
    const data = clipboardData('before');
    fireEvent.copy(document, { clipboardData: data });
    expect(data.store.get('text/plain')).toBe('before');
  });
});

describe('Whiteboard nudging', () => {
  it('moves the selection with arrow keys, 10 units with Shift', () => {
    const { board, add, key } = setup();
    const id = add(rect);
    key('a', { ctrlKey: true });
    key('ArrowRight');
    key('ArrowDown', { shiftKey: true });
    key('ArrowLeft');
    key('ArrowUp');
    expect(board.getShape(id)).toMatchObject({ x: 0, y: 9 });
  });

  it('groups a held key into one undo step', () => {
    const { board, add, key } = setup();
    const id = add(rect);
    board.checkpoint();
    key('a', { ctrlKey: true });
    key('ArrowRight');
    for (let i = 0; i < 5; i++) key('ArrowRight', { repeat: true });
    expect(board.getShape(id)).toMatchObject({ x: 6 });
    act(() => board.undo());
    expect(board.getShape(id)).toMatchObject({ x: 0 });
  });

  it('ignores arrows without a selection', () => {
    const { board, add, key } = setup();
    const id = add(rect);
    key('ArrowRight');
    expect(board.getShape(id)).toMatchObject({ x: 0 });
  });
});

function copyText() {
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  return writeText;
}

describe('Whiteboard sharing', () => {
  it('offers an edit link and a view-only link', async () => {
    const writeText = copyText();
    const loadViewToken = vi.fn(() => Promise.resolve(VIEW_TOKEN));
    setup({ loadViewToken });
    expect(loadViewToken).toHaveBeenCalledWith('test-room');
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: /Copy view-only link/ })));
    expect(writeText).toHaveBeenLastCalledWith(
      `${window.location.origin}${window.location.pathname}?view=${VIEW_TOKEN}`,
    );
    expect(screen.getByRole('button', { name: 'View link copied' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'View link copied' }));
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: /Copy edit link/ })));
    expect(writeText).toHaveBeenLastCalledWith(window.location.href);
  });

  it('disables the view-only link when the server cannot issue one', async () => {
    setup({ loadViewToken: () => Promise.reject(new Error('down')) });
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(screen.getByRole('menuitem', { name: /Copy view-only link/ })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: /Copy view-only link/ })).toHaveTextContent('Unavailable');
  });
});

describe('Whiteboard view-only mode', () => {
  it('shows a badge, only select and pan, and no style panel or undo', () => {
    const loadViewToken = vi.fn(() => Promise.resolve(VIEW_TOKEN));
    setup({ readOnly: true, loadViewToken });
    expect(screen.getByTestId('view-only-badge')).toHaveTextContent('View only');
    const tools = screen
      .getAllByRole('button', { pressed: false })
      .concat(screen.getAllByRole('button', { pressed: true }));
    expect(tools.map((b) => b.getAttribute('aria-label')).sort()).toEqual(['Pan (H)', 'Select (V)']);
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
    expect(loadViewToken).not.toHaveBeenCalled();
  });

  it('can select shapes but not move, delete, nudge, draw or paste', () => {
    const { board, canvas, add, key, drag } = setup({ readOnly: true });
    const id = add(rect);
    fireEvent.pointerDown(canvas, { button: 0, clientX: 25, clientY: 25 });
    fireEvent.pointerUp(canvas, {});
    expect(screen.getAllByTestId('selection')).toHaveLength(1);
    expect(screen.queryByTestId('resize-handle-se')).toBeNull();

    drag([25, 25], [200, 200]);
    key('Delete');
    key('ArrowRight');
    key('d', { ctrlKey: true });
    key('r');
    drag([300, 300], [400, 400]);
    fireEvent.paste(document, {
      clipboardData: clipboardData(JSON.stringify({ kind: 'whiteboard/shapes', version: 1, shapes: [rect] })),
    });
    expect(board.getShapes()).toHaveLength(1);
    expect(board.getShape(id)).toMatchObject({ x: 0, y: 0 });
  });

  it('can still copy shapes out to another board (cut only copies)', () => {
    const { board, add, key } = setup({ readOnly: true });
    add(rect);
    key('a', { ctrlKey: true });
    const data = clipboardData();
    fireEvent.cut(document, { clipboardData: data });
    expect(data.store.get('text/plain')).toContain('whiteboard/shapes');
    expect(board.getShapes()).toHaveLength(1);
  });

  it('shares its own view-only link', async () => {
    const writeText = copyText();
    setup({ readOnly: true });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Share' })));
    expect(writeText).toHaveBeenCalledWith(window.location.href);
  });
});

describe('Whiteboard version history', () => {
  it('restores a saved version as one undoable edit', async () => {
    const conn = fakeConnection();
    const board = conn.board;
    act(() => {
      board.addShape({ type: 'rect', x: 0, y: 0, w: 10, h: 10, stroke: '#111', fill: 'transparent', strokeWidth: 2 });
    });
    const version = structuredClone(board.getShapes());
    act(() => {
      board.checkpoint();
      board.clear();
      board.addShape({
        type: 'ellipse',
        x: 5,
        y: 5,
        w: 10,
        h: 10,
        stroke: '#111',
        fill: 'transparent',
        strokeWidth: 2,
      });
      board.checkpoint();
    });
    const current = structuredClone(board.getShapes());
    const created = Date.now() - 60_000;
    const history = {
      list: vi.fn(async () => ({
        enabled: true,
        versions: [{ id: `${created}-auto`, createdAt: created, reason: 'auto' as const, bytes: 1 }],
      })),
      checkpoint: vi.fn(async () => ({
        id: `${Date.now()}-restore`,
        createdAt: Date.now(),
        reason: 'restore' as const,
        bytes: 1,
      })),
      shapes: vi.fn(async () => version),
    };
    render(
      <Whiteboard
        connection={conn}
        room="test-room"
        identity={{ name: 'Me', color: '#000' }}
        onRename={() => {}}
        loadViewToken={() => Promise.resolve(VIEW_TOKEN)}
        history={history}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    fireEvent.click(await screen.findByRole('button', { name: /Autosave/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));
    await screen.findByTestId('history-notice');
    expect(board.getShapes()).toEqual(version);
    expect(screen.getByTestId('shape-count')).toHaveTextContent('1 shape');

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(board.getShapes()).toEqual(current);
  });

  it('has no history button on a view-only board', () => {
    setup({ readOnly: true });
    expect(screen.queryByRole('button', { name: 'History' })).toBeNull();
  });
});

describe('Whiteboard sticky notes and labels', () => {
  const editor = () => screen.getByRole('textbox', { name: 'Text' });
  const noEditor = () => expect(screen.queryByRole('textbox', { name: 'Text' })).toBeNull();
  const style = { stroke: '#111', fill: 'transparent', strokeWidth: 2 };
  const rect = { type: 'rect', x: 100, y: 100, w: 200, h: 100, ...style } as const;
  const doubleClick = (el: Element, x: number, y: number) =>
    fireEvent.doubleClick(el, { button: 0, clientX: x, clientY: y });

  it('makes a note with one click and opens it for writing', () => {
    const { board, canvas, key, container } = setup();
    key('n');
    fireEvent.pointerDown(canvas, { button: 0, clientX: 300, clientY: 300 });
    fireEvent.pointerUp(canvas, { clientX: 300, clientY: 300 });
    expect(board.getShapes()).toMatchObject([{ type: 'note', x: 220, y: 220, w: 160, h: 160 }]);
    fireEvent.change(editor(), { target: { value: 'Buy milk  ' } });
    fireEvent.keyDown(editor(), { key: 'Enter' });
    noEditor();
    expect(board.getShapes()[0]).toMatchObject({ text: 'Buy milk' });
    expect(container.querySelector('[data-label-for]')).toHaveTextContent('Buy milk');
    // Writing and placing are separate undo steps.
    act(() => board.undo());
    expect(board.getShapes()[0]).not.toHaveProperty('text');
    act(() => board.undo());
    expect(board.getShapes()).toHaveLength(0);
  });

  it('sizes a note by dragging, and keeps it when nothing is written', () => {
    const { board, drag, key } = setup();
    key('n');
    drag([10, 10], [210, 110]);
    fireEvent.keyDown(editor(), { key: 'Escape' });
    noEditor();
    expect(board.getShapes()).toMatchObject([{ type: 'note', w: 200, h: 100 }]);
  });

  it('labels an unfilled rectangle by double-clicking inside it', () => {
    const { board, canvas, add, container } = setup();
    add(rect);
    doubleClick(canvas, 200, 150);
    fireEvent.change(editor(), { target: { value: 'API' } });
    fireEvent.blur(editor());
    expect(board.getShapes()[0]).toMatchObject({ type: 'rect', text: 'API' });
    expect(container.querySelector('[data-label-for]')).toHaveTextContent('API');
  });

  it('hides the label while it is edited, and clearing it keeps the box', () => {
    const { board, canvas, add, container } = setup();
    add({ ...rect, text: 'old' });
    doubleClick(canvas, 200, 150);
    expect(editor()).toHaveValue('old');
    expect(container.querySelector('[data-label-for]')).toBeNull();
    expect(container.querySelector('[data-shape-type="rect"]')).not.toBeNull();
    fireEvent.change(editor(), { target: { value: '' } });
    fireEvent.keyDown(editor(), { key: 'Enter' });
    expect(board.getShapes()).toHaveLength(1);
    expect(board.getShapes()[0]).not.toHaveProperty('text');
  });

  it('writes nothing when the text did not change', () => {
    const { board, canvas, add } = setup();
    add({ ...rect, text: 'same' });
    const before = board.getShapes();
    doubleClick(canvas, 200, 150);
    fireEvent.keyDown(editor(), { key: 'Enter' });
    expect(board.getShapes()).toBe(before);
  });

  it('closes the editor when a peer deletes the box being written in', () => {
    const { board, canvas, add } = setup();
    const id = add(rect);
    doubleClick(canvas, 200, 150);
    fireEvent.change(editor(), { target: { value: 'lost' } });
    act(() => board.deleteShapes([id]));
    noEditor();
    expect(board.getShapes()).toHaveLength(0);
  });

  it('keeps what was typed when a word in the editor is double-clicked', () => {
    const { canvas, add } = setup();
    add({ type: 'text', x: 100, y: 100, text: 'hello', fontSize: 20, ...style });
    doubleClick(canvas, 110, 110);
    fireEvent.change(editor(), { target: { value: 'hello world' } });
    doubleClick(editor(), 110, 110);
    expect(editor()).toHaveValue('hello world');
  });

  it('leaves Enter to an input method that is composing', () => {
    const { canvas, add } = setup();
    add(rect);
    doubleClick(canvas, 200, 150);
    fireEvent.keyDown(editor(), { key: 'Enter', isComposing: true });
    expect(editor()).toBeInTheDocument();
  });

  it('does not open an editor on a view-only board', () => {
    const { canvas, add } = setup({ readOnly: true });
    add({ ...rect, text: 'look' });
    doubleClick(canvas, 200, 150);
    noEditor();
  });
});

describe('Arrows attached to boxes', () => {
  const plain = { stroke: '#000', fill: 'transparent', strokeWidth: 2 };
  function withBoxes() {
    const s = setup();
    const a = s.add({ type: 'rect', x: 100, y: 100, w: 100, h: 100, ...plain });
    const b = s.add({ type: 'rect', x: 400, y: 100, w: 100, h: 100, ...plain });
    const arrow = () => s.board.getShapes().find((x) => x.type === 'arrow') as LineShape;
    return { ...s, a, b, arrow };
  }

  it('attaches both ends when drawn from box to box, and follows a dragged box', () => {
    const { board, drag, key, a, b, arrow } = withBoxes();
    key('a');
    drag([150, 150], [450, 150]);
    expect(arrow()).toMatchObject({ start: { id: a }, end: { id: b }, x1: 205, y1: 150, x2: 395, y2: 150 });
    key('v');
    drag([400, 120], [400, 420]);
    expect(board.getShape(b)).toMatchObject({ y: 400 });
    expect(arrow().y2).toBeGreaterThan(300);
    expect(board.shapes.get(arrow().id)!.get('y2')).toBe(150); // nothing written
    // Drawing it was one undo step.
    act(() => board.undo());
    act(() => board.undo());
    expect(arrow()).toBeUndefined();
  });

  it('outlines the box under the pointer, and stops when the drag ends', () => {
    const { canvas, key } = withBoxes();
    key('a');
    fireEvent.pointerMove(canvas, { clientX: 150, clientY: 150 });
    expect(screen.getAllByTestId('attach-outline')).toHaveLength(1);
    fireEvent.pointerDown(canvas, { button: 0, clientX: 150, clientY: 150 });
    fireEvent.pointerMove(canvas, { clientX: 450, clientY: 150 });
    expect(screen.getAllByTestId('attach-outline')).toHaveLength(2);
    fireEvent.pointerUp(canvas, {});
    expect(screen.queryByTestId('attach-outline')).toBeNull();
  });

  it('leaves arrows inside one box, plain lines and Alt drags loose', () => {
    const { board, canvas, drag, key, arrow } = withBoxes();
    key('a');
    drag([120, 120], [180, 180]);
    expect(arrow()).toMatchObject({ x1: 120, y1: 120, x2: 180, y2: 180 });
    expect(arrow()).not.toHaveProperty('start');
    act(() => board.undo());
    fireEvent.pointerDown(canvas, { button: 0, clientX: 150, clientY: 150, altKey: true });
    fireEvent.pointerMove(canvas, { clientX: 450, clientY: 160, altKey: true });
    fireEvent.pointerUp(canvas, {});
    expect(arrow()).toMatchObject({ x1: 150, y1: 150, x2: 450, y2: 160 });
    expect(arrow()).not.toHaveProperty('end');
    key('l');
    drag([150, 150], [450, 170]);
    const line = board.getShapes().find((s) => s.type === 'line')!;
    expect(line).toMatchObject({ x1: 150, y1: 150, x2: 450, y2: 170 });
  });

  it('detaches and re-attaches by dragging an end handle', () => {
    const { drag, key, a, b, arrow } = withBoxes();
    key('a');
    drag([150, 150], [450, 150]);
    key('v');
    drag([395, 150], [300, 300]);
    expect(arrow()).toMatchObject({ start: { id: a }, x2: 300, y2: 300 });
    expect(arrow()).not.toHaveProperty('end');
    drag([300, 300], [450, 150]);
    expect(arrow()).toMatchObject({ start: { id: a }, end: { id: b }, x2: 395, y2: 150 });
    // Both ends can't sit on one box.
    drag([395, 150], [150, 180]);
    expect(arrow()).toMatchObject({ start: { id: a }, x2: 150, y2: 180 });
    expect(arrow()).not.toHaveProperty('end');
  });
});

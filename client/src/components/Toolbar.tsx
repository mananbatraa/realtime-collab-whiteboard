import type { Tool } from '../board/types';

export const TOOLS: ReadonlyArray<{ tool: Tool; label: string; key: string; icon: string }> = [
  { tool: 'select', label: 'Select', key: 'v', icon: '↖' },
  { tool: 'hand', label: 'Pan', key: 'h', icon: '✋' },
  { tool: 'rect', label: 'Rectangle', key: 'r', icon: '▭' },
  { tool: 'ellipse', label: 'Ellipse', key: 'o', icon: '◯' },
  { tool: 'line', label: 'Line', key: 'l', icon: '╱' },
  { tool: 'arrow', label: 'Arrow', key: 'a', icon: '→' },
  { tool: 'freehand', label: 'Pen', key: 'p', icon: '✎' },
  { tool: 'text', label: 'Text', key: 't', icon: 'T' },
  { tool: 'eraser', label: 'Eraser', key: 'e', icon: '⌫' },
];

export const STROKE_COLORS = ['#1e1e1e', '#e03131', '#2f9e44', '#1971c2', '#f08c00', '#9c36b5'];
export const FILL_COLORS = ['transparent', '#ffc9c9', '#b2f2bb', '#a5d8ff', '#ffec99', '#eebefa'];
export const STROKE_WIDTHS = [1, 2, 4, 8];

interface ToolbarProps {
  tool: Tool;
  onToolChange(tool: Tool): void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
}

export function Toolbar({ tool, onToolChange, canUndo, canRedo, onUndo, onRedo }: ToolbarProps) {
  return (
    <div className="toolbar" role="toolbar" aria-label="Tools">
      {TOOLS.map((t) => (
        <button
          key={t.tool}
          type="button"
          className="tool-button"
          aria-pressed={tool === t.tool}
          aria-label={`${t.label} (${t.key.toUpperCase()})`}
          title={`${t.label} (${t.key.toUpperCase()})`}
          onClick={() => onToolChange(t.tool)}
        >
          <span aria-hidden>{t.icon}</span>
        </button>
      ))}
      <span className="toolbar-divider" />
      <button
        type="button"
        className="tool-button"
        onClick={onUndo}
        disabled={!canUndo}
        aria-label="Undo"
        title="Undo (Ctrl+Z)"
      >
        ↶
      </button>
      <button
        type="button"
        className="tool-button"
        onClick={onRedo}
        disabled={!canRedo}
        aria-label="Redo"
        title="Redo (Ctrl+Shift+Z)"
      >
        ↷
      </button>
    </div>
  );
}

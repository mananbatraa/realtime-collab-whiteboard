import { useEffect, useRef, useState } from 'react';

export type ExportFormat = 'svg' | 'png';

interface ExportMenuProps {
  /** Number of selected shapes; when non-zero only the selection is exported. */
  selectionCount: number;
  disabled: boolean;
  onExport(format: ExportFormat): Promise<void> | void;
}

export function ExportMenu({ selectionCount, disabled, onExport }: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Close when clicking anywhere else.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);

  const run = async (format: ExportFormat) => {
    setOpen(false);
    setError(null);
    try {
      await onExport(format);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    }
  };

  const scope = selectionCount > 0 ? `selection (${selectionCount})` : 'board';
  return (
    <div className="export-menu" ref={rootRef} onPointerDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="text-button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        title={disabled ? 'Nothing to export yet' : `Export ${scope}`}
        onClick={() => setOpen((o) => !o)}
      >
        Export
      </button>
      {open && (
        <div className="export-popover" role="menu" aria-label={`Export ${scope}`}>
          <button type="button" role="menuitem" onClick={() => void run('png')}>
            PNG image
          </button>
          <button type="button" role="menuitem" onClick={() => void run('svg')}>
            SVG vector
          </button>
        </div>
      )}
      {error && (
        <span className="export-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

import type { ShapeStyle } from '../board/types';
import { FILL_COLORS, STROKE_COLORS, STROKE_WIDTHS } from './Toolbar';

interface StylePanelProps {
  style: ShapeStyle;
  onChange(patch: Partial<ShapeStyle>): void;
  selectionCount: number;
  onDelete(): void;
  onDuplicate(): void;
  onBringToFront(): void;
  onSendToBack(): void;
}

/** Colours and stroke width for new shapes, and for the selection if there is one. */
export function StylePanel({
  style,
  onChange,
  selectionCount,
  onDelete,
  onDuplicate,
  onBringToFront,
  onSendToBack,
}: StylePanelProps) {
  return (
    <div className="style-panel" aria-label="Style">
      <fieldset>
        <legend>Stroke</legend>
        {STROKE_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            className="swatch"
            style={{ background: c }}
            aria-label={`Stroke ${c}`}
            aria-pressed={style.stroke === c}
            onClick={() => onChange({ stroke: c })}
          />
        ))}
      </fieldset>
      <fieldset>
        <legend>Fill</legend>
        {FILL_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            className={`swatch${c === 'transparent' ? ' swatch-none' : ''}`}
            style={c === 'transparent' ? undefined : { background: c }}
            aria-label={c === 'transparent' ? 'No fill' : `Fill ${c}`}
            aria-pressed={style.fill === c}
            onClick={() => onChange({ fill: c })}
          />
        ))}
      </fieldset>
      <fieldset>
        <legend>Width</legend>
        {STROKE_WIDTHS.map((w) => (
          <button
            key={w}
            type="button"
            className="width-button"
            aria-label={`Stroke width ${w}`}
            aria-pressed={style.strokeWidth === w}
            onClick={() => onChange({ strokeWidth: w })}
          >
            <span style={{ height: w }} />
          </button>
        ))}
      </fieldset>
      {selectionCount > 0 && (
        <fieldset>
          <legend>{selectionCount} selected</legend>
          <button type="button" className="text-button" onClick={onBringToFront}>
            Front
          </button>
          <button type="button" className="text-button" onClick={onSendToBack}>
            Back
          </button>
          <button type="button" className="text-button" onClick={onDuplicate}>
            Duplicate
          </button>
          <button type="button" className="text-button danger" onClick={onDelete}>
            Delete
          </button>
        </fieldset>
      )}
    </div>
  );
}

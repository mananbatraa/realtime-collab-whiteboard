import { memo } from 'react';
import { arrowHead, freehandPath, rotationTransform } from '../board/geometry';
import { FONT_FAMILY, labelOf } from '../board/label';
import type { BoxShape, Shape } from '../board/types';

interface ShapeViewProps {
  shape: Shape;
  /** Leaves out a box's text, while it is open in the editor. */
  hideLabel?: boolean;
}

/** Renders one shape as SVG. Memoized: shapes are re-created only when they change. */
export const ShapeView = memo(function ShapeView({ shape, hideLabel = false }: ShapeViewProps) {
  const rotate = rotationTransform(shape);
  const common = {
    stroke: shape.stroke,
    strokeWidth: shape.strokeWidth,
    fill: shape.fill === 'transparent' ? 'none' : shape.fill,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'data-shape-id': shape.id,
    'data-shape-type': shape.type,
  };
  const turned = { ...common, transform: rotate };
  switch (shape.type) {
    case 'rect':
    case 'note': {
      const note = shape.type === 'note';
      return (
        <>
          <rect
            x={shape.x}
            y={shape.y}
            width={shape.w}
            height={shape.h}
            rx={note ? 2 : 4}
            {...turned}
            stroke={note ? 'none' : shape.stroke}
          />
          {!hideLabel && <LabelView shape={shape} />}
        </>
      );
    }
    case 'ellipse':
      return (
        <>
          <ellipse
            cx={shape.x + shape.w / 2}
            cy={shape.y + shape.h / 2}
            rx={shape.w / 2}
            ry={shape.h / 2}
            {...turned}
          />
          {!hideLabel && <LabelView shape={shape} />}
        </>
      );
    case 'line':
      return <line x1={shape.x1} y1={shape.y1} x2={shape.x2} y2={shape.y2} {...common} />;
    case 'arrow': {
      const head = arrowHead(shape.x1, shape.y1, shape.x2, shape.y2, 10 + shape.strokeWidth * 2);
      return (
        <g {...common} fill="none">
          <line x1={shape.x1} y1={shape.y1} x2={shape.x2} y2={shape.y2} />
          <polyline points={head.map((p) => `${p.x},${p.y}`).join(' ')} />
        </g>
      );
    }
    case 'freehand':
      return (
        <path
          d={freehandPath(shape.points)}
          {...common}
          transform={`${rotate ? `${rotate} ` : ''}translate(${shape.x} ${shape.y})`}
          fill="none"
        />
      );
    case 'text':
      return (
        <text
          x={shape.x}
          y={shape.y}
          fontSize={shape.fontSize}
          fill={shape.stroke}
          dominantBaseline="hanging"
          fontFamily={FONT_FAMILY}
          style={{ whiteSpace: 'pre', userSelect: 'none' }}
          transform={rotate}
          data-shape-id={shape.id}
          data-shape-type="text"
        >
          {shape.text.split('\n').map((line, i) => (
            <tspan key={i} x={shape.x} dy={i === 0 ? 0 : shape.fontSize * 1.25}>
              {line || ' '}
            </tspan>
          ))}
        </text>
      );
  }
});

/** The wrapped text inside a box. */
function LabelView({ shape }: { shape: BoxShape }) {
  const label = labelOf(shape);
  if (!label) return null;
  return (
    <text
      fontSize={label.fontSize}
      fontFamily={FONT_FAMILY}
      textAnchor="middle"
      fill={shape.stroke}
      style={{ whiteSpace: 'pre', userSelect: 'none' }}
      transform={rotationTransform(shape)}
      data-label-for={shape.id}
    >
      {label.lines.map((line, i) => (
        <tspan key={i} x={label.centerX} y={label.baselines[i]}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

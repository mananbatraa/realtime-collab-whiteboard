import { memo } from 'react';
import { arrowHead, freehandPath, rotationTransform } from '../board/geometry';
import type { Shape } from '../board/types';

/** Renders one shape as SVG. Memoized: shapes are re-created only when they change. */
export const ShapeView = memo(function ShapeView({ shape }: { shape: Shape }) {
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
      return <rect x={shape.x} y={shape.y} width={shape.w} height={shape.h} rx={4} {...turned} />;
    case 'ellipse':
      return (
        <ellipse cx={shape.x + shape.w / 2} cy={shape.y + shape.h / 2} rx={shape.w / 2} ry={shape.h / 2} {...turned} />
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
          fontFamily="ui-sans-serif, system-ui, sans-serif"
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

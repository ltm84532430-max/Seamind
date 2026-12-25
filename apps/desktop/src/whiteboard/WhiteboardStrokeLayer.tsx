import { memo } from 'react';
import { pointsToSmoothSvgPath } from './whiteboard-geometry';
import { strokeToOutlinePath } from './whiteboard-ink';
import type { WhiteboardStroke } from './whiteboard-types';

const StrokePath = memo(function StrokePath({
  stroke,
  selected,
}: {
  stroke: WhiteboardStroke;
  selected: boolean;
}) {
  const isFountain = stroke.tool === 'pen' && stroke.nib === 'fountain';
  if (isFountain) {
    const outline = strokeToOutlinePath(stroke.points, stroke.width);
    if (!outline) return null;
    return (
      <path
        d={outline}
        fill={stroke.color}
        fillOpacity={stroke.opacity}
        className={selected ? 'wb-stroke-selected' : undefined}
      />
    );
  }

  return (
    <path
      d={pointsToSmoothSvgPath(stroke.points)}
      fill="none"
      stroke={stroke.color}
      strokeWidth={stroke.width}
      strokeOpacity={stroke.opacity}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={
        stroke.tool === 'highlighter'
          ? `wb-stroke-highlighter${selected ? ' wb-stroke-selected' : ''}`
          : selected
            ? 'wb-stroke-selected'
            : undefined
      }
    />
  );
});

export const WhiteboardStrokeLayer = memo(function WhiteboardStrokeLayer({
  strokes,
  liveStroke,
  selectedStrokeIds,
}: {
  strokes: readonly WhiteboardStroke[];
  liveStroke: WhiteboardStroke | null;
  selectedStrokeIds?: ReadonlySet<string>;
}) {
  // Render highlighters underneath ink so markers never muddy handwriting
  const highlighters = strokes.filter((s) => s.tool === 'highlighter');
  const inks = strokes.filter((s) => s.tool !== 'highlighter');
  const liveIsHl = liveStroke?.tool === 'highlighter';

  return (
    <svg className="wb-svg-layer wb-svg-strokes" aria-hidden="true">
      <g className="wb-strokes-highlighters">
        {highlighters.map((stroke) => (
          <StrokePath
            key={stroke.id}
            stroke={stroke}
            selected={Boolean(selectedStrokeIds?.has(stroke.id))}
          />
        ))}
        {liveStroke && liveIsHl && (
          <StrokePath stroke={liveStroke} selected={false} />
        )}
      </g>
      <g className="wb-strokes-ink">
        {inks.map((stroke) => (
          <StrokePath
            key={stroke.id}
            stroke={stroke}
            selected={Boolean(selectedStrokeIds?.has(stroke.id))}
          />
        ))}
        {liveStroke && !liveIsHl && (
          <StrokePath stroke={liveStroke} selected={false} />
        )}
      </g>
    </svg>
  );
});

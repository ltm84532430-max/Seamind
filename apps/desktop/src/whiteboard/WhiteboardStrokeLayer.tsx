import { memo } from 'react';
import { pointsToSmoothSvgPath } from './whiteboard-geometry';
import type { WhiteboardStroke } from './whiteboard-types';

const StrokePath = memo(function StrokePath({
  stroke,
}: {
  stroke: WhiteboardStroke;
}) {
  return (
    <path
      d={pointsToSmoothSvgPath(stroke.points)}
      fill="none"
      stroke={stroke.color}
      strokeWidth={stroke.width}
      strokeOpacity={stroke.opacity}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
});

export const WhiteboardStrokeLayer = memo(function WhiteboardStrokeLayer({
  strokes,
  liveStroke,
}: {
  strokes: readonly WhiteboardStroke[];
  liveStroke: WhiteboardStroke | null;
}) {
  return (
    <svg className="wb-svg-layer wb-svg-strokes" aria-hidden="true">
      {strokes.map((stroke) => (
        <StrokePath key={stroke.id} stroke={stroke} />
      ))}
      {liveStroke && <StrokePath stroke={liveStroke} />}
    </svg>
  );
});

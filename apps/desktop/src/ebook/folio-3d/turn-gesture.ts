/**
 * Velocity-aware inertial commit decision for interactive pointer drags & flicks.
 * A fast short flick commits the flip even before crossing 28% of the page width;
 * a slow hesitant release settles smoothly back onto the stack.
 */
export function computeTurnCommitDecision(
  dir: 'next' | 'prev',
  progress: number,
  velocityPerSec: number,
  isQuickClick: boolean,
): boolean {
  if (isQuickClick) return true;
  if (dir === 'next') {
    if (velocityPerSec > 0.72 && progress > 0.06) return true;
    if (velocityPerSec < -0.72 && progress < 0.86) return false;
    return progress > 0.26;
  }
  if (velocityPerSec < -0.72 && progress < 0.94) return true;
  if (velocityPerSec > 0.72 && progress > 0.14) return false;
  return progress < 0.74;
}

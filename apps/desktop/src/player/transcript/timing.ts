import type { TranscriptCue } from './types';

const CUE_END_GRACE_SECONDS = 0.3;

export function findActiveCueIndex(
  cues: readonly TranscriptCue[],
  seconds: number,
): number {
  let activeIndex = -1;
  let latestStart = -Infinity;
  for (const [index, cue] of cues.entries()) {
    // Overlapping cues should switch as soon as the next cue starts.
    if (
      cue.start > latestStart &&
      seconds >= cue.start &&
      seconds <= cue.end + CUE_END_GRACE_SECONDS
    ) {
      latestStart = cue.start;
      activeIndex = index;
    }
  }
  return activeIndex;
}

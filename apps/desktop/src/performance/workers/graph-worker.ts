import { stepGalaxyPhysics } from '../../graph/galaxy-physics';
import { stepPathStarPhysics } from '../../player/learning-path-layout';
import type { Warmup } from './use-graph-warmup';

self.onmessage = ({ data }: MessageEvent<Warmup>) => {
  for (let i = 0; i < data.steps; i++) {
    const running =
      data.kind === 'galaxy'
        ? stepGalaxyPhysics(data.state, data.config, data.visible)
        : stepPathStarPhysics(data.state, data.config, data.visible);
    if (!running) break;
  }
  self.postMessage(data.state);
};

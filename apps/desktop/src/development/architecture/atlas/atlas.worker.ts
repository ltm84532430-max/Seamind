import { buildProject } from './atlas-model';
import type { AtlasSnapshot } from './graph';

self.onmessage = ({
  data,
}: {
  data: { snapshot: AtlasSnapshot; name: string };
}) => {
  try {
    self.postMessage(buildProject(data.snapshot, data.name));
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};

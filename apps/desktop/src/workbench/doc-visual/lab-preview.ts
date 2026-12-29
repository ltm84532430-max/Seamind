import { parseLabScene, type LabScene } from './doc-lab-model';

// Only publish complete, independently validated objects from the root scenes
// array. A partial stream is disposable. The final reply is parsed separately.
export function createLabPreview(receive: (scenes: LabScene[]) => void) {
  let buffer = '',
    depth = 0,
    quoted = false,
    escaped = false,
    stringStart = 0;
  let array = false,
    sceneStart = -1,
    done = false;
  const scenes: LabScene[] = [];
  return (chunk: string) => {
    if (done || !chunk) return;
    if (buffer.length + chunk.length > 180000) {
      done = true;
      return;
    }
    const offset = buffer.length;
    buffer += chunk;
    for (let i = offset; i < buffer.length; i++) {
      const char = buffer[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') quoted = false;
        continue;
      }
      if (char === '"') {
        quoted = true;
        stringStart = i;
        continue;
      }
      if (char === '[' || char === '{') {
        if (
          depth === 1 &&
          char === '[' &&
          /^"scenes"\s*:\s*$/.test(buffer.slice(stringStart, i))
        )
          array = true;
        if (array && depth === 2 && char === '{') sceneStart = i;
        depth++;
      } else if (char === ']' || char === '}') {
        depth--;
        if (array && depth === 2 && char === '}' && sceneStart >= 0) {
          try {
            scenes.push(
              parseLabScene(JSON.parse(buffer.slice(sceneStart, i + 1))),
            );
          } catch {
            done = true;
            return;
          }
          sceneStart = -1;
          receive([...scenes]);
          if (scenes.length === 5) {
            done = true;
            return;
          }
        }
        if (array && depth < 2) {
          done = true;
          return;
        }
      }
    }
  };
}

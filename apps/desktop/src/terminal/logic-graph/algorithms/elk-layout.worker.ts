import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js';

/* ==========================================================================
   Seamind Code Logic Intelligence 2.0 — Dedicated ELK.js Web Worker
   Runs compound layered layout + obstacle-avoiding orthogonal routing off
   the UI thread so 200+ node graphs never drop a frame.
   ========================================================================== */

interface ElkWorkerRequest {
  id: number;
  graph: ElkNode;
}

interface ElkWorkerResponse {
  id: number;
  result?: ElkNode;
  error?: string;
}

const elk = new ELK();

self.onmessage = async (event: MessageEvent<ElkWorkerRequest>) => {
  const { id, graph } = event.data;
  try {
    const result = await elk.layout(graph);
    const msg: ElkWorkerResponse = { id, result };
    self.postMessage(msg);
  } catch (err) {
    const msg: ElkWorkerResponse = {
      id,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(msg);
  }
};

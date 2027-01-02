import {
  buildMesh,
  fieldsFor,
  type SurfaceSpec,
  type Layer,
} from '../solvers/surface-analysis';
import { integrate, type IntegralQuery } from '../solvers/surface-integrals';
import { solveField, type FieldProblem } from '../solvers/field-equations';

export type AnalysisRequest = {
  spec: SurfaceSpec;
  layer: Layer;
  query?: IntegralQuery;
};
export type AnalysisJob = AnalysisRequest | { problem: FieldProblem };
self.onmessage = ({ data }: MessageEvent<AnalysisJob>) => {
  try {
    if ('problem' in data) {
      const result = solveField(data.problem);
      self.postMessage(
        { result },
        { transfer: result.frames.map((frame) => frame.buffer) },
      );
      return;
    }
    const { spec, layer, query } = data;
    if (query) {
      const mesh =
        query.kind === 'surface' || query.kind === 'flux'
          ? buildMesh(spec)
          : undefined;
      const level =
        query.region === 'inside' && spec.kind === 'implicit'
          ? fieldsFor(spec)[0]
          : undefined;
      self.postMessage({ result: integrate(query, spec.params, mesh, level) });
    } else {
      const mesh = buildMesh(spec, layer);
      self.postMessage(
        { result: mesh },
        {
          transfer: [
            mesh.positions.buffer,
            mesh.indices.buffer,
            ...(mesh.normals ? [mesh.normals.buffer] : []),
            ...(mesh.uv ? [mesh.uv.buffer] : []),
          ],
        },
      );
    }
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

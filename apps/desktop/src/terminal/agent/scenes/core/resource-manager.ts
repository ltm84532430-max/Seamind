import {
  Mesh,
  InstancedMesh,
  Points,
  LineSegments,
  type Object3D,
  type Material,
} from 'three';
export async function read(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('Missing scene asset ' + url);
  return response.arrayBuffer();
}
export function release(root: Object3D) {
  const materials = new Set<Material>();
  root.traverse((obj) => {
    if (
      obj instanceof Mesh ||
      obj instanceof Points ||
      obj instanceof LineSegments
    ) {
      if (obj instanceof InstancedMesh) obj.dispose();
      obj.geometry.dispose();
      for (const m of [obj.material].flat()) materials.add(m);
    }
  });
  for (const mat of materials) mat.dispose();
}

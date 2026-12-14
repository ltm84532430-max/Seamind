import type {
  GraphAlgorithmKind,
  GraphTheoryConfig,
} from '../../domain/math-studio-types';
import type { GraphTheoryResult } from '../../solvers/math-solvers';

interface GraphTheoryInspectorProps {
  config: GraphTheoryConfig;
  result: GraphTheoryResult;
  playing: boolean;
  onTogglePlay: () => void;
  onStopPlay: () => void;
  onUpdate: (patch: Partial<GraphTheoryConfig>) => void;
}

export function GraphTheoryInspector({
  config,
  result,
  playing,
  onTogglePlay,
  onStopPlay,
  onUpdate,
}: GraphTheoryInspectorProps) {
  return (
    <div className="math-controls-group">
      <div className="math-seg-row">
        {(
          [
            ['dijkstra', 'Dijkstra'],
            ['prim', 'Prim MST'],
            ['bfs', 'BFS'],
            ['dfs', 'DFS'],
          ] as Array<[GraphAlgorithmKind, string]>
        ).map(([alg, label]) => (
          <button
            key={alg}
            type="button"
            className={`math-seg-btn${config.algorithm === alg ? ' is-active' : ''}`}
            onClick={() => {
              onStopPlay();
              onUpdate({ algorithm: alg, currentStep: 0 });
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="math-two-col">
        <label className="math-field">
          <span>起始节点</span>
          <select
            className="math-select"
            value={result.startNode}
            onChange={(e) =>
              onUpdate({ startNode: e.target.value, currentStep: 0 })
            }
          >
            {result.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.id}
              </option>
            ))}
          </select>
        </label>
        <label className="math-check math-check-inline">
          <input
            type="checkbox"
            checked={config.directed}
            onChange={(e) =>
              onUpdate({ directed: e.target.checked, currentStep: 0 })
            }
          />
          <span>有向图</span>
        </label>
      </div>

      <label className="math-slider-field">
        <div className="math-slider-head">
          <span>算法步进播放</span>
          <strong>
            {Math.min(config.currentStep + 1, result.frames.length)} /{' '}
            {result.frames.length}
          </strong>
        </div>
        <div className="math-playback-row">
          <button
            type="button"
            className="math-chip-btn"
            onClick={() => {
              onStopPlay();
              onUpdate({ currentStep: Math.max(0, config.currentStep - 1) });
            }}
          >
            上一步
          </button>
          <button
            type="button"
            className="math-chip-btn"
            onClick={onTogglePlay}
          >
            {playing ? '暂停' : '▶ 播放'}
          </button>
          <button
            type="button"
            className="math-chip-btn"
            onClick={() => {
              onStopPlay();
              onUpdate({
                currentStep: Math.min(
                  result.frames.length - 1,
                  config.currentStep + 1,
                ),
              });
            }}
          >
            下一步
          </button>
        </div>
        <input
          type="range"
          min={0}
          max={Math.max(0, result.frames.length - 1)}
          value={Math.min(
            config.currentStep,
            Math.max(0, result.frames.length - 1),
          )}
          onChange={(e) => {
            onStopPlay();
            onUpdate({ currentStep: Number(e.target.value) });
          }}
        />
      </label>

      <label className="math-field">
        <span>边权列表（每行：起点 终点 权重）</span>
        <textarea
          className="math-edge-textarea"
          rows={7}
          spellCheck={false}
          value={config.edgesText}
          onChange={(e) =>
            onUpdate({ edgesText: e.target.value, currentStep: 0 })
          }
        />
      </label>
    </div>
  );
}

import { useState } from 'react';
import { type LabScene } from './doc-lab-model';
import { LabWidgets } from './LabWidgets';
import { LabIcon } from './LabIcon';

export function LabPreview({ scenes }: { scenes: LabScene[] }) {
  const [selected, setSelected] = useState(0);
  const [index, seek] = useState(0);
  const scene = scenes[selected] ?? scenes[0];
  if (!scene) return null;
  const step = Math.min(index, scene.steps.length - 1);
  const current = scene.steps[step];
  return (
    <div className="doc-lab lab-preview">
      <div className="lab-row">
        <strong>预览 · {scenes.length} 个场景</strong>
        <select
          aria-label="预览场景"
          value={selected}
          onChange={(e) => {
            setSelected(Number(e.target.value));
            seek(0);
          }}
        >
          {scenes.map((s, i) => (
            <option key={i} value={i}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      <div className="lab-track">
        <LabWidgets key={selected} scene={scene} index={step} onSeek={seek} />
      </div>
      <div className="lab-row">
        <button
          type="button"
          aria-label="预览上一步"
          disabled={!step}
          onClick={() => seek(step - 1)}
        >
          <LabIcon name="prev" />
        </button>
        <strong>
          {step + 1} / {scene.steps.length} · {current.title}
        </strong>
        <button
          type="button"
          aria-label="预览下一步"
          disabled={step === scene.steps.length - 1}
          onClick={() => seek(step + 1)}
        >
          <LabIcon name="next" />
        </button>
      </div>
    </div>
  );
}

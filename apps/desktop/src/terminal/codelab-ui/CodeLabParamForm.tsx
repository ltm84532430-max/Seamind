import { memo, useEffect, useRef, useState } from 'react';
import type {
  CodeLabFormFieldSpec,
  CodeLabFormSpec,
  DataScalarValue,
} from '../terminal-api';
import { LabPlayIcon } from '../CodeLabIcons';

export interface CodeLabParamFormProps {
  spec: CodeLabFormSpec;
  cellParams?: Record<string, DataScalarValue>;
  isRunning?: boolean;
  onChangeParams?: (
    nextParams: Record<string, DataScalarValue>,
    autoRun: boolean,
  ) => void;
}

export function mergeFormParamValues(
  spec: CodeLabFormSpec,
  overrides?: Record<string, DataScalarValue>,
): Record<string, DataScalarValue> {
  const merged: Record<string, DataScalarValue> = {};
  for (const field of spec.fields) {
    if (
      overrides &&
      Object.prototype.hasOwnProperty.call(overrides, field.name)
    ) {
      merged[field.name] = overrides[field.name];
    } else {
      merged[field.name] = field.value;
    }
  }
  return merged;
}

export function resetFormParamValues(
  spec: CodeLabFormSpec,
): Record<string, DataScalarValue> {
  const defaults: Record<string, DataScalarValue> = {};
  for (const field of spec.fields) {
    defaults[field.name] =
      field.defaultValue !== undefined ? field.defaultValue : field.value;
  }
  return defaults;
}

function coerceFieldInput(
  field: CodeLabFormFieldSpec,
  raw: string | boolean,
): DataScalarValue {
  if (field.kind === 'checkbox') {
    return Boolean(raw);
  }
  if (field.kind === 'slider' || field.kind === 'number') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : field.value;
  }
  if (field.kind === 'select' && field.options?.length) {
    const matched = field.options.find((opt) => String(opt) === String(raw));
    if (matched !== undefined) return matched;
  }
  return String(raw);
}

export const CodeLabParamForm = memo(function CodeLabParamForm({
  spec,
  cellParams,
  isRunning = false,
  onChangeParams,
}: CodeLabParamFormProps) {
  const [draft, setDraft] = useState<Record<string, DataScalarValue>>(() =>
    mergeFormParamValues(spec, cellParams),
  );
  const debounceRef = useRef<number | null>(null);

  useEffect(() => {
    setDraft(mergeFormParamValues(spec, cellParams));
  }, [spec, cellParams]);

  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
      }
    };
  }, []);

  if (!spec.fields || spec.fields.length === 0) return null;

  const commitChange = (
    next: Record<string, DataScalarValue>,
    mode: 'immediate' | 'debounced',
  ) => {
    setDraft(next);
    if (!onChangeParams) return;
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (mode === 'immediate') {
      onChangeParams(next, true);
    } else {
      onChangeParams(next, false);
      debounceRef.current = window.setTimeout(() => {
        debounceRef.current = null;
        onChangeParams(next, true);
      }, 260);
    }
  };

  const handleReset = () => {
    const defaults = resetFormParamValues(spec);
    commitChange(defaults, 'immediate');
  };

  const handleManualRun = () => {
    if (!onChangeParams) return;
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    onChangeParams(draft, true);
  };

  return (
    <div
      className="cl-param-form"
      role="region"
      aria-label={spec.title || '交互参数面板'}
    >
      <div className="cl-param-form-head">
        <div className="cl-param-form-title-row">
          <span className="cl-param-badge">PARAMS</span>
          <span className="cl-param-title">
            {spec.title || '实时参数控制条 (sm_param)'}
          </span>
        </div>
        <div className="cl-param-actions">
          <button
            type="button"
            className="cl-param-btn"
            onClick={handleReset}
            disabled={isRunning}
            title="恢复参数默认值并重跑"
          >
            重置默认
          </button>
          <button
            type="button"
            className="cl-param-btn is-primary"
            onClick={handleManualRun}
            disabled={isRunning}
            title="立即应用当前参数并重跑此格"
          >
            <LabPlayIcon size={9.5} />
            <span>{isRunning ? '重跑中…' : '应用重跑'}</span>
          </button>
        </div>
      </div>

      <div className="cl-param-grid">
        {spec.fields.map((field) => {
          const curVal =
            draft[field.name] !== undefined ? draft[field.name] : field.value;
          return (
            <div key={field.name} className={`cl-param-field is-${field.kind}`}>
              <label
                className="cl-param-label"
                htmlFor={`sm-param-${field.name}`}
              >
                <span>{field.label || field.name}</span>
                {field.kind === 'slider' && (
                  <strong className="cl-param-readout">
                    {String(curVal ?? '')}
                  </strong>
                )}
              </label>

              {field.kind === 'slider' && (
                <input
                  id={`sm-param-${field.name}`}
                  type="range"
                  className="cl-param-slider"
                  min={field.min ?? 0}
                  max={field.max ?? 100}
                  step={field.step ?? 1}
                  value={
                    typeof curVal === 'number' ? curVal : Number(curVal ?? 0)
                  }
                  onChange={(e) => {
                    const coerced = coerceFieldInput(field, e.target.value);
                    commitChange(
                      { ...draft, [field.name]: coerced },
                      'debounced',
                    );
                  }}
                />
              )}

              {field.kind === 'number' && (
                <input
                  id={`sm-param-${field.name}`}
                  type="number"
                  className="cl-param-input"
                  min={field.min ?? undefined}
                  max={field.max ?? undefined}
                  step={field.step ?? 'any'}
                  value={curVal == null ? '' : String(curVal)}
                  onChange={(e) => {
                    const coerced = coerceFieldInput(field, e.target.value);
                    commitChange(
                      { ...draft, [field.name]: coerced },
                      'debounced',
                    );
                  }}
                />
              )}

              {field.kind === 'select' && (
                <select
                  id={`sm-param-${field.name}`}
                  className="cl-param-select"
                  value={curVal == null ? '' : String(curVal)}
                  onChange={(e) => {
                    const coerced = coerceFieldInput(field, e.target.value);
                    commitChange(
                      { ...draft, [field.name]: coerced },
                      'immediate',
                    );
                  }}
                >
                  {(field.options ?? []).map((opt, idx) => (
                    <option key={`${String(opt)}-${idx}`} value={String(opt)}>
                      {String(opt)}
                    </option>
                  ))}
                </select>
              )}

              {field.kind === 'checkbox' && (
                <label className="cl-param-check-wrap">
                  <input
                    id={`sm-param-${field.name}`}
                    type="checkbox"
                    checked={Boolean(curVal)}
                    onChange={(e) => {
                      const coerced = coerceFieldInput(field, e.target.checked);
                      commitChange(
                        { ...draft, [field.name]: coerced },
                        'immediate',
                      );
                    }}
                  />
                  <span>{curVal ? '开启' : '关闭'}</span>
                </label>
              )}

              {field.kind === 'text' && (
                <input
                  id={`sm-param-${field.name}`}
                  type="text"
                  className="cl-param-input"
                  value={curVal == null ? '' : String(curVal)}
                  onChange={(e) => {
                    const coerced = coerceFieldInput(field, e.target.value);
                    commitChange(
                      { ...draft, [field.name]: coerced },
                      'debounced',
                    );
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
});

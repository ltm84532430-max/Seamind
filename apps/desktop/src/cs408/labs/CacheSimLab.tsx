import { useEffect, useMemo, useState } from 'react';
import {
  CACHE_PRESETS,
  parseCacheAccessTrace,
  simulateCache,
  type CacheConfig,
  type CacheMappingMode,
  type CacheReplacementPolicy,
  type CacheWritePolicy,
} from '../engines/cache-sim';
import { LabPresetSelect, LabToolGroup } from '../components/LabChrome';

export function CacheSimLab() {
  const [presetId, setPresetId] = useState(CACHE_PRESETS[0].id);
  const [config, setConfig] = useState<CacheConfig>(CACHE_PRESETS[0].config);
  const [traceText, setTraceText] = useState(CACHE_PRESETS[0].trace);
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);

  const ops = useMemo(() => parseCacheAccessTrace(traceText), [traceText]);
  const sim = useMemo(() => simulateCache(config, ops), [config, ops]);

  const maxStep = Math.max(0, sim.steps.length - 1);
  const clampedStep = Math.min(stepIdx, maxStep);
  const current = sim.steps[clampedStep] ?? null;

  useEffect(() => {
    if (!playing) return;
    if (clampedStep >= maxStep) {
      setPlaying(false);
      return;
    }
    const id = window.setInterval(() => {
      setStepIdx((prev) => (prev < maxStep ? prev + 1 : prev));
    }, 680);
    return () => window.clearInterval(id);
  }, [playing, clampedStep, maxStep]);

  function patchConfig(patch: Partial<CacheConfig>) {
    setPresetId('custom');
    setConfig((prev) => ({ ...prev, ...patch }));
  }

  return (
    <div className="cs-lab-layout is-cache">
      {/* Left: Cache Hardware Config + Trace Editor */}
      <aside className="cs-cache-config">
        <div className="cs-card">
          <div className="cs-panel-kicker">Cache 硬件参数</div>

          <div className="cs-form-grid">
            <label>
              <span>地址位宽</span>
              <select
                value={config.addressBits}
                onChange={(e) =>
                  patchConfig({
                    addressBits: Number(
                      e.target.value,
                    ) as CacheConfig['addressBits'],
                  })
                }
              >
                <option value={8}>8 bit</option>
                <option value={12}>12 bit</option>
                <option value={16}>16 bit</option>
                <option value={32}>32 bit</option>
              </select>
            </label>

            <label>
              <span>块大小 (Block)</span>
              <select
                value={config.blockSizeBytes}
                onChange={(e) =>
                  patchConfig({
                    blockSizeBytes: Number(
                      e.target.value,
                    ) as CacheConfig['blockSizeBytes'],
                  })
                }
              >
                <option value={4}>4 B</option>
                <option value={8}>8 B</option>
                <option value={16}>16 B</option>
                <option value={32}>32 B</option>
                <option value={64}>64 B</option>
              </select>
            </label>

            <label>
              <span>Cache 总行数</span>
              <select
                value={config.totalLines}
                onChange={(e) =>
                  patchConfig({
                    totalLines: Number(
                      e.target.value,
                    ) as CacheConfig['totalLines'],
                  })
                }
              >
                <option value={4}>4 行</option>
                <option value={8}>8 行</option>
                <option value={16}>16 行</option>
                <option value={32}>32 行</option>
              </select>
            </label>

            <label>
              <span>映射方式</span>
              <select
                value={config.mapping}
                onChange={(e) => {
                  const m = e.target.value as CacheMappingMode;
                  patchConfig({
                    mapping: m,
                    associativity:
                      m === 'direct'
                        ? 1
                        : m === 'set-assoc'
                          ? (Math.max(2, config.associativity) as 2 | 4 | 8)
                          : config.associativity,
                  });
                }}
              >
                <option value="direct">直接映射</option>
                <option value="set-assoc">组相联</option>
                <option value="fully-assoc">全相联</option>
              </select>
            </label>

            {config.mapping === 'set-assoc' && (
              <label>
                <span>相联度 (路数)</span>
                <select
                  value={config.associativity}
                  onChange={(e) =>
                    patchConfig({
                      associativity: Number(
                        e.target.value,
                      ) as CacheConfig['associativity'],
                    })
                  }
                >
                  <option value={2}>2 路</option>
                  <option value={4}>4 路</option>
                  <option value={8}>8 路</option>
                </select>
              </label>
            )}

            <label>
              <span>替换策略</span>
              <select
                value={config.replacement}
                onChange={(e) =>
                  patchConfig({
                    replacement: e.target.value as CacheReplacementPolicy,
                  })
                }
              >
                <option value="LRU">LRU (最近最少使用)</option>
                <option value="FIFO">FIFO (先进先出)</option>
              </select>
            </label>

            <label>
              <span>写策略</span>
              <select
                value={config.writePolicy}
                onChange={(e) =>
                  patchConfig({
                    writePolicy: e.target.value as CacheWritePolicy,
                  })
                }
              >
                <option value="write-back">写回法 (脏位 D)</option>
                <option value="write-through">全写法 (写直达)</option>
              </select>
            </label>
          </div>
        </div>

        <div className="cs-card">
          <div className="cs-panel-kicker">408 容量与位开销公式</div>
          <div className="cs-code-table">
            <div>
              <span>组数 × 路数</span>
              <code>
                {sim.geometry.numSets} 组 × {sim.geometry.effectiveWays} 路
              </code>
            </div>
            <div>
              <span>地址切分</span>
              <code>
                Tag {sim.geometry.tagBits}b | Idx {sim.geometry.indexBits}b |
                Off {sim.geometry.offsetBits}b
              </code>
            </div>
            <div>
              <span>数据区容量</span>
              <code>{sim.geometry.dataBytes} B</code>
            </div>
            <div>
              <span>每行标记开销</span>
              <code>{sim.geometry.metadataBitsPerLine} bit</code>
            </div>
            <div>
              <span>总硬件位数</span>
              <code className="is-accent">
                {sim.geometry.totalCacheBits} bit
              </code>
            </div>
          </div>
        </div>

        <div className="cs-card cs-grow-card">
          <div className="cs-panel-kicker">访存地址序列 (R/W 地址)</div>
          <textarea
            className="cs-trace-textarea"
            rows={4}
            aria-label="Cache 访存地址序列"
            value={traceText}
            onChange={(e) => {
              setPlaying(false);
              setPresetId('custom');
              setTraceText(e.target.value);
              setStepIdx(0);
            }}
          />
          <small className="cs-muted">
            支持逗号或换行分隔，例如 <code>R 0x000, W 0x004, R 0x080</code>。
          </small>
        </div>
      </aside>

      {/* Center: Address Split + Live Cache Set Matrix + Trace Timeline */}
      <section className="cs-main-stage cs-cache-main">
        <div className="cs-cmdbar">
          <div className="cs-cmdbar-left">
            <LabPresetSelect
              label="案例"
              value={presetId}
              options={[
                ...(presetId === 'custom'
                  ? [{ id: 'custom', label: '自定义访存配置' }]
                  : []),
                ...CACHE_PRESETS.map((p) => ({
                  id: p.id,
                  label: p.title,
                  title: p.description,
                })),
              ]}
              onChange={(id) => {
                const found = CACHE_PRESETS.find((p) => p.id === id);
                if (!found) return;
                setPlaying(false);
                setPresetId(found.id);
                setConfig(found.config);
                setTraceText(found.trace);
                setStepIdx(0);
              }}
            />
          </div>
          <div className="cs-cmdbar-right">
            <LabToolGroup>
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setStepIdx(0);
                }}
              >
                重置
              </button>
              <button
                type="button"
                disabled={clampedStep <= 0}
                onClick={() => {
                  setPlaying(false);
                  setStepIdx((s) => Math.max(0, s - 1));
                }}
              >
                ◀
              </button>
              <button
                type="button"
                disabled={clampedStep >= maxStep}
                onClick={() => {
                  setPlaying(false);
                  setStepIdx((s) => Math.min(maxStep, s + 1));
                }}
              >
                ▶
              </button>
            </LabToolGroup>
            <button
              type="button"
              className="cs-primary-btn"
              disabled={sim.steps.length <= 1}
              onClick={() => {
                if (clampedStep >= maxStep) setStepIdx(0);
                setPlaying((v) => !v);
              }}
            >
              {playing ? '暂停' : '播放'}
            </button>
          </div>
        </div>

        {/* KPI Bar */}
        <div className="cs-kv-grid is-4">
          <div className="cs-kv cs-card">
            <span>全局命中率</span>
            <strong>{sim.hitRate.toFixed(1)}%</strong>
          </div>
          <div className="cs-kv cs-card">
            <span>命中 / 缺失</span>
            <strong>
              {sim.hits} / {sim.misses}
            </strong>
          </div>
          <div className="cs-kv cs-card">
            <span>写回主存次数</span>
            <strong>{sim.writeBacks}</strong>
          </div>
          <div className="cs-kv cs-card">
            <span>平均访存时间 AMAT</span>
            <strong>{sim.amat.toFixed(2)} 周期</strong>
          </div>
        </div>

        {/* Current Address Binary Dissection */}
        {current && (
          <div className="cs-card cs-cache-addr-card">
            <div className="cs-line-between">
              <div className="cs-inline-actions">
                <span className="cs-badge">
                  第 {current.step} / {sim.steps.length} 步
                </span>
                <strong className="cs-mono">
                  {current.op.kind === 'W' ? '写 (W)' : '读 (R)'}{' '}
                  {current.addressHex}
                </strong>
                <span
                  className={`cs-verdict ${current.hit ? 'is-hit' : 'is-miss'}`}
                >
                  {current.hit ? '命中 HIT' : `缺失 MISS · ${current.missKind}`}
                </span>
                {current.writeBackTriggered && (
                  <span className="cs-badge is-warn">
                    淘汰脏块 {current.evictedTagHex} → 写回主存
                  </span>
                )}
                {!current.writeBackTriggered && current.evictedTagHex && (
                  <span className="cs-badge">
                    淘汰块 Tag {current.evictedTagHex}
                  </span>
                )}
              </div>
              <span className="cs-muted cs-mono">
                定位：Set {current.index} · Way {current.wayUsed}
              </span>
            </div>

            <div className="cs-addr-split">
              <div className="cs-addr-part is-tag">
                <small>
                  Tag ({sim.geometry.tagBits}b) = {current.tagBits} (0x
                  {current.tag.toString(16).toUpperCase()})
                </small>
                <code>{current.tagBits}</code>
              </div>
              {sim.geometry.indexBits > 0 && (
                <div className="cs-addr-part is-idx">
                  <small>
                    Index ({sim.geometry.indexBits}b) = Set {current.index}
                  </small>
                  <code>{current.indexBits}</code>
                </div>
              )}
              <div className="cs-addr-part is-off">
                <small>
                  Offset ({sim.geometry.offsetBits}b) = +{current.offset}B
                </small>
                <code>{current.offsetBits}</code>
              </div>
            </div>
          </div>
        )}

        {/* Cache Set × Way Matrix */}
        <div className="cs-card cs-grow-card cs-table-scroll">
          <div className="cs-panel-kicker">Cache 组相联表实时快照</div>
          <table className="cs-data-table cs-cache-table">
            <thead>
              <tr>
                <th>组 Set</th>
                {Array.from({ length: sim.geometry.effectiveWays }, (_, w) => (
                  <th key={w}>Way {w}（V / D / Tag / 块基址）</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(current?.setsSnapshot ?? []).map((setLines, sIdx) => (
                <tr key={sIdx}>
                  <td className="cs-mono">
                    <strong>Set {sIdx}</strong>
                  </td>
                  {setLines.map((line) => {
                    const isActiveCell =
                      current &&
                      current.index === sIdx &&
                      current.wayUsed === line.wayIndex;
                    return (
                      <td
                        key={line.wayIndex}
                        className={
                          isActiveCell
                            ? current.hit
                              ? 'cs-cache-hit-cell'
                              : 'cs-cache-miss-cell'
                            : ''
                        }
                      >
                        <div className="cs-cache-slot">
                          <span
                            className={`cs-slot-flag${line.valid ? ' is-v' : ''}`}
                          >
                            V={line.valid ? 1 : 0}
                          </span>
                          {config.writePolicy === 'write-back' && (
                            <span
                              className={`cs-slot-flag${line.dirty ? ' is-d' : ''}`}
                            >
                              D={line.dirty ? 1 : 0}
                            </span>
                          )}
                          <code className="cs-slot-tag">{line.tagHex}</code>
                          <span className="cs-muted cs-mono">
                            {line.blockBaseHex}
                          </span>
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Clickable Access Timeline Strip */}
        <div className="cs-trace-strip">
          {sim.steps.map((s, idx) => (
            <button
              key={s.step}
              type="button"
              className={`cs-trace-chip ${s.hit ? 'is-hit' : 'is-miss'}${idx === clampedStep ? ' is-current' : ''}`}
              onClick={() => {
                setPlaying(false);
                setStepIdx(idx);
              }}
            >
              <span>#{s.step}</span>
              <code>
                {s.op.kind} {s.addressHex}
              </code>
              <strong>{s.hit ? 'H' : 'M'}</strong>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

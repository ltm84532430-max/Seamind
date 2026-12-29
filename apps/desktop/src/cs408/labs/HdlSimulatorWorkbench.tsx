import { useEffect, useMemo, useRef, useState } from 'react';
import {
  HDL_LAB_PRESETS,
  hdlAstToVisualCircuit,
  HdlSimulatorSession,
  listBuiltinChipNames,
  parseHdl,
  runHdlTestScript,
  type HdlChipAst,
  type HdlEvalSnapshot,
  type HdlPinState,
} from '../engines/hdl-sim';
import type { LogicCircuit } from '../engines/logic-sim';
import {
  LabDivider,
  LabPaneHeader,
  LabPresetSelect,
  LabToolGroup,
} from '../components/LabChrome';

export interface HdlSimulatorWorkbenchProps {
  externalHdl?: { source: string; version: number } | null;
  onSwitchToEda?: () => void;
  onSwitchToPcb: () => void;
  onSynthesizeToSchematic: (circuit: LogicCircuit) => void;
}

type PinDisplayFormat = 'dec' | 'bin' | 'hex';

function formatPinValue(pin: HdlPinState, fmt: PinDisplayFormat): string {
  if (fmt === 'bin') return pin.binary;
  if (fmt === 'hex') return pin.hex;
  return String(pin.signed);
}

export function HdlSimulatorWorkbench({
  externalHdl,
  onSwitchToEda,
  onSwitchToPcb,
  onSynthesizeToSchematic,
}: HdlSimulatorWorkbenchProps) {
  const [presetId, setPresetId] = useState(HDL_LAB_PRESETS[0].id);
  const [hdlSource, setHdlSource] = useState(HDL_LAB_PRESETS[0].hdl);
  const [testScript, setTestScript] = useState(HDL_LAB_PRESETS[0].testScript);
  const [format, setFormat] = useState<PinDisplayFormat>('dec');
  const [customChips, setCustomChips] = useState<Record<string, HdlChipAst>>(
    {},
  );
  const [stepCursor, setStepCursor] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const sessionRef = useRef<HdlSimulatorSession | null>(null);
  const [manualSnap, setManualSnap] = useState<HdlEvalSnapshot | null>(null);

  useEffect(() => {
    if (!externalHdl) return;
    setPresetId('from-schematic');
    setHdlSource(externalHdl.source);
    setTestScript(
      '// 可在此编写 set / eval / tick / tock / expect 断言脚本\neval, output;',
    );
    setStepCursor(null);
    setNotice('已从 PCB 原理图导出 HDL 网表，可直接编辑、验真或封装入库。');
  }, [externalHdl]);

  const parsed = useMemo(() => parseHdl(hdlSource), [hdlSource]);

  useEffect(() => {
    if (!parsed.ok || !parsed.ast) {
      sessionRef.current = null;
      setManualSnap(null);
      return;
    }
    try {
      const sess = new HdlSimulatorSession(parsed.ast, customChips);
      sessionRef.current = sess;
      setManualSnap(sess.eval('eval'));
    } catch (err) {
      sessionRef.current = null;
      setManualSnap({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        converged: false,
        tickCount: 0,
        phase: 'eval',
        inputs: [],
        outputs: [],
        internals: [],
      });
    }
  }, [parsed, customChips]);

  const testReport = useMemo(() => {
    if (stepCursor === null) {
      return runHdlTestScript(hdlSource, testScript, customChips);
    }
    return runHdlTestScript(hdlSource, testScript, customChips, stepCursor);
  }, [hdlSource, testScript, customChips, stepCursor]);

  const activeSnap =
    stepCursor !== null && testReport.lastSnapshot
      ? testReport.lastSnapshot
      : manualSnap;

  const activeScriptLine =
    stepCursor !== null && stepCursor > 0
      ? (testReport.steps[Math.min(stepCursor - 1, testReport.steps.length - 1)]
          ?.lineNumber ?? null)
      : null;

  function updateManualPin(pinName: string, rawVal: number) {
    const sess = sessionRef.current;
    if (!sess) return;
    setStepCursor(null);
    sess.setInput(pinName, rawVal);
    setManualSnap(sess.eval('eval'));
  }

  function handleClockAction(kind: 'eval' | 'tick' | 'tock') {
    const sess = sessionRef.current;
    if (!sess) return;
    setStepCursor(null);
    if (kind === 'eval') setManualSnap(sess.eval('eval'));
    else if (kind === 'tick') setManualSnap(sess.tick());
    else setManualSnap(sess.tock());
  }

  function handleSaveCustomChip() {
    if (!parsed.ok || !parsed.ast) {
      setNotice('当前 HDL 存在语法错误，请修正后再封装入库。');
      return;
    }
    const ast = parsed.ast;
    setCustomChips((prev) => ({ ...prev, [ast.name]: ast }));
    setNotice(
      `已将芯片「${ast.name}」封装入库，可在其他 HDL 的 PARTS 段直接实例化。`,
    );
  }

  function handleSynthesize() {
    if (!parsed.ok || !parsed.ast) return;
    onSynthesizeToSchematic(hdlAstToVisualCircuit(parsed.ast));
  }

  const builtinNames = useMemo(() => listBuiltinChipNames(), []);
  const customNames = Object.keys(customChips);

  const presetOptions = useMemo(() => {
    const base = HDL_LAB_PRESETS.map((p) => ({
      id: p.id,
      label: p.title,
      meta: p.badge,
      title: p.description,
    }));
    if (presetId === 'from-schematic') {
      return [
        { id: 'from-schematic', label: '原理图导出网表', meta: '自定义' },
        ...base,
      ];
    }
    return base;
  }, [presetId]);

  return (
    <div className="cs-hdl-root">
      {/* Single Unified 36px Command Bar */}
      <div className="cs-cmdbar">
        <div className="cs-cmdbar-left">
          <div className="cs-segmented">
            {onSwitchToEda && (
              <button type="button" onClick={onSwitchToEda}>
                Rust EDA 工程台
              </button>
            )}
            <button type="button" onClick={onSwitchToPcb}>
              经典 PCB
            </button>
            <button type="button" className="is-on">
              HDL 验真台
            </button>
          </div>
          <LabDivider />
          <LabPresetSelect
            label="芯片"
            value={presetId}
            options={presetOptions}
            onChange={(id) => {
              const found = HDL_LAB_PRESETS.find((p) => p.id === id);
              if (!found) return;
              setPresetId(found.id);
              setHdlSource(found.hdl);
              setTestScript(found.testScript);
              setStepCursor(null);
              setNotice(null);
            }}
          />
        </div>

        <div className="cs-cmdbar-right">
          <LabToolGroup title="引脚显示进制">
            {(['dec', 'bin', 'hex'] as const).map((f) => (
              <button
                key={f}
                type="button"
                className={format === f ? 'is-on' : ''}
                onClick={() => setFormat(f)}
              >
                {f.toUpperCase()}
              </button>
            ))}
          </LabToolGroup>

          <LabToolGroup title="单拍组合与时序激励">
            <button type="button" onClick={() => handleClockAction('eval')}>
              Eval
            </button>
            <button
              type="button"
              onClick={() => handleClockAction('tick')}
              title="上升沿采样"
            >
              Tick ↑
            </button>
            <button
              type="button"
              onClick={() => handleClockAction('tock')}
              title="下降沿锁存输出"
            >
              Tock ↓
            </button>
          </LabToolGroup>

          <LabDivider />

          <button
            type="button"
            className="cs-pill-btn"
            disabled={!parsed.ok}
            onClick={handleSaveCustomChip}
            title="将当前 CHIP 封装为可复用的自定义芯片"
          >
            封装入库
          </button>

          <button
            type="button"
            className="cs-primary-btn"
            disabled={!parsed.ok}
            onClick={handleSynthesize}
            title="将 HDL 网表综合为可交互 PCB 原理图"
          >
            综合至原理图
          </button>
        </div>
      </div>

      {notice && (
        <div className="cs-inline-banner is-ok">
          <span>{notice}</span>
          <button
            type="button"
            className="cs-ghost-btn"
            onClick={() => setNotice(null)}
          >
            关闭
          </button>
        </div>
      )}

      {/* Docked Structural Split-Pane Workbench (Hardware Simulator 2.5 style) */}
      <div className="cs-hdl-dock">
        {/* Left Structural Column: Unified Pin Matrix + Docked HDL Editor */}
        <section className="cs-hdl-col-left">
          <LabPaneHeader
            title={
              parsed.ok && parsed.ast
                ? `CHIP ${parsed.ast.name}`
                : 'CHIP 语法解析异常'
            }
            meta={
              <>
                <span className="cs-mono">
                  Time {activeSnap?.tickCount ?? 0}
                  {activeSnap?.phase === 'tick' ? '+' : ''}
                </span>
                <span>·</span>
                <span title={`内置芯片：${builtinNames.join(', ')}`}>
                  标准库 {builtinNames.length}
                  {customNames.length > 0
                    ? ` + 自定义 ${customNames.join(', ')}`
                    : ''}
                </span>
              </>
            }
          />

          {/* 3-Column Docked Pin Tables (Input | Internal | Output) */}
          <div className="cs-hdl-pin-matrix">
            {/* Input Pins */}
            <div className="cs-hdl-pin-cell">
              <div className="cs-subhead-bar">
                <span>Input Pins</span>
                <span className="cs-mono">
                  {activeSnap?.inputs.length ?? 0}
                </span>
              </div>
              <div className="cs-table-scroll">
                <table className="cs-data-table cs-hdl-pin-table">
                  <thead>
                    <tr>
                      <th>引脚</th>
                      <th>宽</th>
                      <th>值</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(activeSnap?.inputs ?? []).map((p) => (
                      <tr key={p.name}>
                        <td className="cs-mono">{p.name}</td>
                        <td className="cs-mono cs-muted">{p.width}b</td>
                        <td>
                          {p.width === 1 ? (
                            <button
                              type="button"
                              className={`cs-pin-bit-btn${p.value ? ' is-high' : ''}`}
                              onClick={() =>
                                updateManualPin(p.name, p.value ? 0 : 1)
                              }
                            >
                              {p.value}
                            </button>
                          ) : (
                            <input
                              type="number"
                              className="cs-hdl-num-input"
                              value={p.signed}
                              onChange={(e) =>
                                updateManualPin(
                                  p.name,
                                  Number(e.target.value) || 0,
                                )
                              }
                            />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Internal Pins */}
            <div className="cs-hdl-pin-cell">
              <div className="cs-subhead-bar">
                <span>Internal Pins</span>
                <span className="cs-mono">
                  {activeSnap?.internals.length ?? 0}
                </span>
              </div>
              <div className="cs-table-scroll">
                <table className="cs-data-table cs-hdl-pin-table">
                  <thead>
                    <tr>
                      <th>导线</th>
                      <th>值</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(activeSnap?.internals ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={2} className="cs-muted">
                          无内部导线
                        </td>
                      </tr>
                    ) : (
                      (activeSnap?.internals ?? []).map((p) => (
                        <tr key={p.name}>
                          <td className="cs-mono">{p.name}</td>
                          <td
                            className={`cs-mono${p.value !== 0 ? ' is-pin-lit' : ''}`}
                          >
                            {formatPinValue(p, format)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Output Pins */}
            <div className="cs-hdl-pin-cell">
              <div className="cs-subhead-bar">
                <span>Output Pins</span>
                <span className="cs-mono">
                  {activeSnap?.outputs.length ?? 0}
                </span>
              </div>
              <div className="cs-table-scroll">
                <table className="cs-data-table cs-hdl-pin-table">
                  <thead>
                    <tr>
                      <th>输出</th>
                      <th>值</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(activeSnap?.outputs ?? []).map((p) => (
                      <tr key={p.name}>
                        <td className="cs-mono">{p.name}</td>
                        <td
                          className={`cs-mono${p.value !== 0 ? ' is-pin-lit' : ''}`}
                        >
                          {formatPinValue(p, format)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Docked HDL Source Editor */}
          <div className="cs-hdl-editor-dock">
            <LabPaneHeader
              title="HDL 硬件描述源码"
              meta="支持多位总线 x[16] 与位切片 out[0..7]"
              actions={
                parsed.ok && parsed.ast ? (
                  <span className="cs-mono cs-muted">
                    {parsed.ast.parts.length} parts
                  </span>
                ) : null
              }
            />
            <textarea
              className="cs-dock-textarea"
              spellCheck={false}
              aria-label="HDL 源码编辑器"
              value={hdlSource}
              onChange={(e) => {
                setHdlSource(e.target.value);
                setStepCursor(null);
              }}
            />
            {(!parsed.ok || activeSnap?.ok === false) && (
              <div className="cs-dock-error">
                {parsed.error ?? activeSnap?.error}
              </div>
            )}
          </div>
        </section>

        {/* Right Structural Column: Docked Test Script + Compare Diff Table */}
        <section className="cs-hdl-col-right">
          <div className="cs-hdl-script-dock">
            <LabPaneHeader
              title="测试脚本 (.tst)"
              meta={
                activeScriptLine !== null ? (
                  <span className="cs-mono">▶ L{activeScriptLine}</span>
                ) : (
                  <span className="cs-mono">
                    {testReport.steps.length} steps
                  </span>
                )
              }
              actions={
                <LabToolGroup>
                  <button
                    type="button"
                    onClick={() => setStepCursor(0)}
                    title="重置测试进度"
                  >
                    重置
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setStepCursor((prev) =>
                        Math.min((prev ?? 0) + 1, testReport.steps.length),
                      )
                    }
                  >
                    单步 ({stepCursor ?? testReport.steps.length}/
                    {testReport.steps.length})
                  </button>
                  <button
                    type="button"
                    className={stepCursor === null ? 'is-on' : ''}
                    onClick={() => setStepCursor(null)}
                  >
                    全部验真
                  </button>
                </LabToolGroup>
              }
            />
            <textarea
              className="cs-dock-textarea"
              spellCheck={false}
              aria-label="硬件验证脚本"
              value={testScript}
              onChange={(e) => {
                setTestScript(e.target.value);
                setStepCursor(null);
              }}
            />
          </div>

          <div className="cs-hdl-compare-dock">
            <LabPaneHeader
              title="输出比对 (.cmp)"
              actions={
                testReport.totalChecks > 0 ? (
                  <span
                    className={`cs-verdict ${testReport.allPassed ? 'is-hit' : 'is-miss'}`}
                  >
                    {testReport.allPassed
                      ? `PASS ${testReport.passCount}/${testReport.totalChecks}`
                      : `DIFF ${testReport.passCount}/${testReport.totalChecks}`}
                  </span>
                ) : null
              }
            />

            {!testReport.ok ? (
              <div className="cs-dock-error">{testReport.error}</div>
            ) : testReport.rows.length === 0 ? (
              <p className="cs-empty-hint" style={{ padding: 12 }}>
                点击「单步」或「全部验真」运行脚本断言。
              </p>
            ) : (
              <div className="cs-table-scroll">
                <table className="cs-data-table cs-dock-table">
                  <thead>
                    <tr>
                      <th style={{ width: 44 }}>拍</th>
                      <th>输入向量</th>
                      <th>实际输出</th>
                      <th style={{ width: 64 }}>判定</th>
                    </tr>
                  </thead>
                  <tbody>
                    {testReport.rows.map((r, i) => (
                      <tr key={i} className={r.passed ? '' : 'is-diff-fail'}>
                        <td className="cs-mono">{r.label}</td>
                        <td className="cs-mono cs-muted">
                          {Object.entries(r.inputs)
                            .map(([k, v]) => `${k}=${v}`)
                            .join(' ')}
                        </td>
                        <td className="cs-mono">
                          {Object.entries(r.outputs)
                            .map(([k, v]) => `${k}=${v}`)
                            .join(' ')}
                          {!r.passed && (
                            <div className="cs-diff-err">
                              {r.mismatches.join('；')}
                            </div>
                          )}
                        </td>
                        <td>
                          <span
                            className={`cs-verdict ${r.passed ? 'is-hit' : 'is-miss'}`}
                          >
                            {r.passed ? 'PASS' : 'DIFF'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

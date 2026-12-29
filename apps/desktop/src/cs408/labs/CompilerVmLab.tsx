import { useEffect, useMemo, useState } from 'react';
import {
  compileFullStack,
  FULLSTACK_PRESETS,
  simulateStackVm,
  type AstNode,
} from '../engines/fullstack-compiler';
import {
  LabDivider,
  LabPaneHeader,
  LabPresetSelect,
  LabToolGroup,
} from '../components/LabChrome';

function AstTreeBranch({
  node,
  depth,
  activeLine,
  onSelectLine,
}: {
  node: AstNode;
  depth: number;
  activeLine: number | null;
  onSelectLine: (line: number) => void;
}) {
  const isHl = activeLine !== null && node.sourceLine === activeLine;
  return (
    <div className="cs-ast-branch">
      <button
        type="button"
        className={`cs-ast-row${isHl ? ' is-hl' : ''}`}
        style={{ paddingLeft: 8 + depth * 12 }}
        onClick={() => onSelectLine(node.sourceLine)}
      >
        <span className="cs-ast-kind">{node.kind}</span>
        <code className="cs-ast-lbl">{node.label}</code>
        <span className="cs-ast-ln cs-mono">L{node.sourceLine}</span>
      </button>
      {node.children.map((ch) => (
        <AstTreeBranch
          key={ch.id}
          node={ch}
          depth={depth + 1}
          activeLine={activeLine}
          onSelectLine={onSelectLine}
        />
      ))}
    </div>
  );
}

export function CompilerVmLab() {
  const [presetId, setPresetId] = useState(FULLSTACK_PRESETS[0].id);
  const [source, setSource] = useState(FULLSTACK_PRESETS[0].code);
  const [editingCode, setEditingCode] = useState(false);
  const [pane2Tab, setPane2Tab] = useState<'ast' | 'symbols' | 'tokens'>('ast');
  const [selectedLine, setSelectedLine] = useState<number | null>(4);
  const [selectedVmIdx, setSelectedVmIdx] = useState<number | null>(null);
  const [vmStep, setVmStep] = useState(0);
  const [playing, setPlaying] = useState(false);

  const compiled = useMemo(() => compileFullStack(source), [source]);
  const vmTrace = useMemo(
    () => (compiled.ok ? simulateStackVm(compiled.vmLines, 260) : []),
    [compiled],
  );

  const maxStep = Math.max(0, vmTrace.length - 1);
  const clampedStep = Math.min(vmStep, maxStep);
  const curSnap = vmTrace[clampedStep] ?? null;

  useEffect(() => {
    if (!playing) return;
    if (clampedStep >= maxStep) {
      setPlaying(false);
      return;
    }
    const id = window.setInterval(() => {
      setVmStep((s) => (s < maxStep ? s + 1 : s));
    }, 450);
    return () => window.clearInterval(id);
  }, [playing, clampedStep, maxStep]);

  const effectiveLine = selectedLine ?? (curSnap ? curSnap.sourceLine : null);
  const effectiveVmIdx = selectedVmIdx ?? (curSnap ? curSnap.vmIndex : null);
  const sourceLines = useMemo(() => source.split(/\r?\n/), [source]);

  const presetOptions = useMemo(() => {
    const base = FULLSTACK_PRESETS.map((p) => ({
      id: p.id,
      label: p.title,
      meta: p.badge,
      title: p.description,
    }));
    if (presetId === 'custom') {
      return [{ id: 'custom', label: '自定义 Jack 程序' }, ...base];
    }
    return base;
  }, [presetId]);

  return (
    <div className="cs-cc-root">
      {/* Single Unified 36px Command Bar */}
      <div className="cs-cmdbar">
        <div className="cs-cmdbar-left">
          <LabPresetSelect
            label="程序"
            value={presetId}
            options={presetOptions}
            onChange={(id) => {
              const found = FULLSTACK_PRESETS.find((p) => p.id === id);
              if (!found) return;
              setPlaying(false);
              setPresetId(found.id);
              setSource(found.code);
              setVmStep(0);
              setSelectedLine(null);
              setSelectedVmIdx(null);
            }}
          />
          {curSnap && curSnap.outputs.length > 0 && (
            <>
              <LabDivider />
              <span className="cs-verdict is-hit cs-mono">
                OUT: [{curSnap.outputs.join(', ')}]
              </span>
            </>
          )}
        </div>

        <div className="cs-cmdbar-right">
          <span className="cs-mono cs-muted">
            Step {vmTrace.length ? clampedStep + 1 : 0}/{vmTrace.length}
          </span>

          <LabToolGroup>
            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setSelectedLine(null);
                setSelectedVmIdx(null);
                setVmStep(0);
              }}
            >
              重置
            </button>
            <button
              type="button"
              disabled={clampedStep <= 0}
              onClick={() => {
                setPlaying(false);
                setSelectedLine(null);
                setSelectedVmIdx(null);
                setVmStep((s) => Math.max(0, s - 1));
              }}
            >
              ◀
            </button>
            <button
              type="button"
              disabled={clampedStep >= maxStep}
              onClick={() => {
                setPlaying(false);
                setSelectedLine(null);
                setSelectedVmIdx(null);
                setVmStep((s) => Math.min(maxStep, s + 1));
              }}
            >
              ▶
            </button>
          </LabToolGroup>

          <button
            type="button"
            className="cs-primary-btn"
            disabled={vmTrace.length <= 1}
            onClick={() => {
              setSelectedLine(null);
              setSelectedVmIdx(null);
              if (clampedStep >= maxStep) setVmStep(0);
              setPlaying((v) => !v);
            }}
          >
            {playing ? '暂停 VM' : '步进运行 VM'}
          </button>
        </div>
      </div>

      {!compiled.ok && (
        <div className="cs-dock-error">编译错误：{compiled.error}</div>
      )}

      {/* Docked 4-Column Synchronized Compilation Pipeline */}
      <div className="cs-cc-quad">
        <section className="cs-cc-pane">
          <LabPaneHeader
            title="1 · Jack 高级源码"
            actions={
              <button
                type="button"
                className={`cs-mini-btn${editingCode ? ' is-on' : ''}`}
                onClick={() => setEditingCode((v) => !v)}
              >
                {editingCode ? '完成' : '编辑'}
              </button>
            }
          />
          {editingCode ? (
            <textarea
              className="cs-dock-textarea"
              spellCheck={false}
              aria-label="Jack 高级语言编辑器"
              value={source}
              onChange={(e) => {
                setPlaying(false);
                setPresetId('custom');
                setSource(e.target.value);
                setVmStep(0);
              }}
            />
          ) : (
            <div className="cs-cc-scroll cs-mono">
              {sourceLines.map((ln, idx) => {
                const lineNo = idx + 1;
                const isExec = curSnap?.sourceLine === lineNo;
                const isSel = effectiveLine === lineNo;
                return (
                  <div
                    key={lineNo}
                    className={`cs-cc-code-row${isSel ? ' is-hl' : ''}${isExec ? ' is-exec' : ''}`}
                    onClick={() => {
                      setSelectedLine(lineNo);
                      setSelectedVmIdx(null);
                    }}
                  >
                    <span className="cs-cc-ln">{lineNo}</span>
                    <pre className="cs-cc-pre">{ln || ' '}</pre>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="cs-cc-pane">
          <LabPaneHeader
            title="2 · 语法解析"
            actions={
              <LabToolGroup>
                <button
                  type="button"
                  className={pane2Tab === 'ast' ? 'is-on' : ''}
                  onClick={() => setPane2Tab('ast')}
                >
                  AST
                </button>
                <button
                  type="button"
                  className={pane2Tab === 'symbols' ? 'is-on' : ''}
                  onClick={() => setPane2Tab('symbols')}
                >
                  符号表
                </button>
                <button
                  type="button"
                  className={pane2Tab === 'tokens' ? 'is-on' : ''}
                  onClick={() => setPane2Tab('tokens')}
                >
                  Tokens
                </button>
              </LabToolGroup>
            }
          />

          <div className="cs-cc-scroll">
            {pane2Tab === 'ast' && compiled.ast && (
              <AstTreeBranch
                node={compiled.ast}
                depth={0}
                activeLine={effectiveLine}
                onSelectLine={(line) => {
                  setSelectedLine(line);
                  setSelectedVmIdx(null);
                }}
              />
            )}

            {pane2Tab === 'symbols' && (
              <table className="cs-data-table cs-dock-table">
                <thead>
                  <tr>
                    <th>作用域</th>
                    <th>名称</th>
                    <th>类型</th>
                    <th>段#</th>
                  </tr>
                </thead>
                <tbody>
                  {compiled.symbols.map((s, i) => (
                    <tr key={`${s.scope}-${s.name}-${i}`}>
                      <td className="cs-mono cs-muted">{s.scope}</td>
                      <td className="cs-mono">
                        <strong>{s.name}</strong>
                      </td>
                      <td className="cs-mono">{s.type}</td>
                      <td className="cs-mono">
                        {s.kind} {s.index}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {pane2Tab === 'tokens' && (
              <div className="cs-token-cloud">
                {compiled.tokens.map((tok, i) => (
                  <button
                    key={i}
                    type="button"
                    className={`cs-token-chip is-${tok.kind}${effectiveLine === tok.line ? ' is-hl' : ''}`}
                    onClick={() => {
                      setSelectedLine(tok.line);
                      setSelectedVmIdx(null);
                    }}
                  >
                    <code>{tok.value}</code>
                    <small>L{tok.line}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="cs-cc-pane">
          <LabPaneHeader
            title="3 · 栈式 VM IR"
            meta={`${compiled.vmLines.length} ops`}
          />
          <div className="cs-cc-scroll cs-mono">
            {compiled.vmLines.map((v) => {
              const isIp = curSnap?.vmIndex === v.index;
              const isLineMatch =
                effectiveLine !== null && v.sourceLine === effectiveLine;
              const isVmSel = effectiveVmIdx === v.index;
              return (
                <div
                  key={v.index}
                  className={`cs-cc-vm-row${isLineMatch ? ' is-hl' : ''}${isIp || isVmSel ? ' is-exec' : ''}`}
                  onClick={() => {
                    setSelectedVmIdx(v.index);
                    setSelectedLine(v.sourceLine);
                  }}
                >
                  <span className="cs-cc-ln">{isIp ? '▶' : v.index}</span>
                  <span className="cs-cc-vm-txt">{v.text}</span>
                  <span className="cs-ast-ln">L{v.sourceLine}</span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="cs-cc-pane">
          <LabPaneHeader
            title="4 · Hack 汇编 / 机器码"
            meta={`${compiled.hackInstructions.length}w`}
          />
          <div className="cs-cc-scroll cs-mono">
            {compiled.asmLines.slice(0, 420).map((a) => {
              const isVmMatch =
                effectiveVmIdx !== null && a.vmIndex === effectiveVmIdx;
              const isLineMatch =
                effectiveVmIdx === null &&
                effectiveLine !== null &&
                a.sourceLine === effectiveLine;
              return (
                <div
                  key={a.asmIndex}
                  className={`cs-cc-asm-row${isVmMatch ? ' is-exec' : isLineMatch ? ' is-hl' : ''}`}
                  onClick={() => {
                    setSelectedVmIdx(a.vmIndex);
                    setSelectedLine(a.sourceLine);
                  }}
                >
                  <span className="cs-cc-ln">
                    {a.romPc !== null ? a.romPc : '·'}
                  </span>
                  <span className="cs-cc-asm-txt">{a.text}</span>
                  <span className="cs-cc-bin-txt">{a.binary ?? ''}</span>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Bottom Docked Stack VM Runtime Bench */}
      <div className="cs-vm-bench">
        <LabPaneHeader
          title="栈式虚拟机运行时"
          meta={curSnap ? curSnap.note : undefined}
          actions={
            curSnap ? (
              <div className="cs-kpi-inline">
                <span>
                  SP <strong>{curSnap.sp}</strong>
                </span>
                <span>
                  LCL <strong>{curSnap.lcl}</strong>
                </span>
                <span>
                  ARG <strong>{curSnap.arg}</strong>
                </span>
                <span>
                  THIS <strong>{curSnap.thisPtr}</strong>
                </span>
                <span>
                  THAT <strong>{curSnap.thatPtr}</strong>
                </span>
              </div>
            ) : null
          }
        />

        <div className="cs-vm-bench-grid">
          <div className="cs-vm-box">
            <div className="cs-subhead-bar">
              <span>调用栈帧</span>
              <span className="cs-mono">{curSnap?.frames.length ?? 0}</span>
            </div>
            <div className="cs-vm-frames">
              {(curSnap?.frames ?? []).map((f, i) => (
                <div
                  key={`${f.funcName}-${i}`}
                  className={`cs-vm-frame-chip${i === (curSnap?.frames.length ?? 1) - 1 ? ' is-top' : ''}`}
                >
                  <strong className="cs-mono">{f.funcName}</strong>
                  <span className="cs-mono cs-muted">
                    a:{f.argCount} l:{f.localCount}
                    {f.returnAddr >= 0 ? ` @${f.returnAddr}` : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="cs-vm-box">
            <div className="cs-subhead-bar">
              <span>栈内存 RAM[256..SP-1]</span>
              <span className="cs-mono">{curSnap?.stack.length ?? 0}</span>
            </div>
            <div className="cs-vm-stack-strip">
              {(curSnap?.stack ?? []).length === 0 ? (
                <span className="cs-muted">栈空 (SP=256)</span>
              ) : (
                (curSnap?.stack ?? []).slice(-18).map((slot) => (
                  <div
                    key={slot.addr}
                    className={`cs-vm-slot${slot.tag ? ' is-marked' : ''}`}
                  >
                    <small className="cs-mono">
                      {slot.addr}
                      {slot.tag ? ` ${slot.tag}` : ''}
                    </small>
                    <strong className="cs-mono">{slot.value}</strong>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="cs-vm-box">
            <div className="cs-subhead-bar">
              <span>对象堆 Heap[2048..]</span>
              <span className="cs-mono">{curSnap?.heap.length ?? 0}</span>
            </div>
            <div className="cs-vm-stack-strip">
              {(curSnap?.heap ?? []).length === 0 ? (
                <span className="cs-muted">尚未分配对象</span>
              ) : (
                (curSnap?.heap ?? []).map((h) => (
                  <div
                    key={h.addr}
                    className={`cs-vm-slot${curSnap && curSnap.thisPtr === h.addr ? ' is-marked' : ''}`}
                  >
                    <small className="cs-mono">
                      @{h.addr}
                      {curSnap && curSnap.thisPtr === h.addr ? ' THIS' : ''}
                    </small>
                    <strong className="cs-mono">{h.value}</strong>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

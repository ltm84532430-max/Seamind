import { useMemo, useState } from 'react';
import {
  computeAoeCriticalPath,
  DEFAULT_AOE_EDGES,
  DEFAULT_AOE_NODES,
  simulateAvlSequence,
  simulateBTreeSequence,
  simulateHashProbing,
  simulateKmpMatch,
  simulateRbSequence,
  type BTreeNodeSnap,
} from '../engines/ds-sim';

type DsTab = 'trees' | 'btree' | 'kmp' | 'hash' | 'aoe';

function BTreeNodeView({ node }: { node: BTreeNodeSnap }) {
  return (
    <div className="cs-btree-node">
      <div className="cs-btree-keys">
        {node.keys.length > 0 ? (
          node.keys.map((k) => (
            <span key={k} className="cs-btree-key">
              {k}
            </span>
          ))
        ) : (
          <span className="cs-muted">空</span>
        )}
      </div>
      {node.children.length > 0 && (
        <div className="cs-btree-children">
          {node.children.map((child, idx) => (
            <BTreeNodeView key={idx} node={child} />
          ))}
        </div>
      )}
    </div>
  );
}

export function DsTreeGraphLab() {
  const [tab, setTab] = useState<DsTab>('trees');

  // AVL / Red-Black Tree state
  const [treeKind, setTreeKind] = useState<'avl' | 'rb'>('avl');
  const [treeInput, setTreeInput] = useState('30, 20, 10, 25, 40, 50, 45, 5');
  const [treeStepIdx, setTreeStepIdx] = useState(99);

  // B-Tree state
  const [bOrder, setBOrder] = useState<3 | 4 | 5>(3);
  const [bInput, setBInput] = useState('10, 20, 30, 40, 50, 60, 70, 25, 35');
  const [bStepIdx, setBStepIdx] = useState(99);

  // KMP state
  const [kmpText, setKmpText] = useState('ababaababaaababa');
  const [kmpPat, setKmpPat] = useState('ababaa');
  const [useNextval, setUseNextval] = useState(true);
  const [kmpStepIdx, setKmpStepIdx] = useState(0);

  // Hash state
  const [hashInput, setHashInput] = useState(
    '19, 14, 23, 1, 68, 20, 84, 27, 55',
  );
  const [hashSize, setHashSize] = useState(11);
  const [hashMod, setHashMod] = useState(11);

  // AOE state
  const [aoeEdges, setAoeEdges] = useState(() =>
    DEFAULT_AOE_EDGES.map((e) => ({ ...e })),
  );

  const treeKeys = useMemo(
    () =>
      treeInput
        .split(/[\s,，]+/)
        .map(Number)
        .filter((n) => Number.isFinite(n))
        .slice(0, 16),
    [treeInput],
  );
  const treeSteps = useMemo(
    () =>
      treeKind === 'avl'
        ? simulateAvlSequence(treeKeys)
        : simulateRbSequence(treeKeys),
    [treeKind, treeKeys],
  );
  const curTreeIdx = Math.min(treeStepIdx, Math.max(0, treeSteps.length - 1));
  const curTree = treeSteps[curTreeIdx] ?? null;

  const bKeys = useMemo(
    () =>
      bInput
        .split(/[\s,，]+/)
        .map(Number)
        .filter((n) => Number.isFinite(n))
        .slice(0, 18),
    [bInput],
  );
  const bSteps = useMemo(
    () => simulateBTreeSequence(bKeys, bOrder),
    [bKeys, bOrder],
  );
  const curBIdx = Math.min(bStepIdx, Math.max(0, bSteps.length - 1));
  const curB = bSteps[curBIdx] ?? null;

  const kmpRes = useMemo(
    () => simulateKmpMatch(kmpText, kmpPat, useNextval),
    [kmpText, kmpPat, useNextval],
  );
  const curKmpIdx = Math.min(kmpStepIdx, Math.max(0, kmpRes.steps.length - 1));
  const curKmp = kmpRes.steps[curKmpIdx] ?? null;

  const hashKeys = useMemo(
    () =>
      hashInput
        .split(/[\s,，]+/)
        .map(Number)
        .filter((n) => Number.isFinite(n))
        .slice(0, 20),
    [hashInput],
  );
  const hashRes = useMemo(
    () => simulateHashProbing(hashKeys, hashSize, hashMod),
    [hashKeys, hashSize, hashMod],
  );

  const aoeRes = useMemo(
    () => computeAoeCriticalPath(DEFAULT_AOE_NODES, aoeEdges),
    [aoeEdges],
  );

  return (
    <div className="cs-scroll-stage">
      <div className="cs-subbar">
        <div className="cs-segmented">
          {(
            [
              ['trees', 'AVL / 红黑树'],
              ['btree', 'B 树分裂'],
              ['kmp', 'KMP next / nextval'],
              ['hash', '哈希探测 & ASL'],
              ['aoe', 'AOE 关键路径'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={tab === id ? 'is-on' : ''}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'trees' && (
        <div className="cs-alu-grid">
          <section className="cs-card">
            <div className="cs-line-between">
              <div className="cs-inline-actions">
                <div className="cs-segmented">
                  <button
                    type="button"
                    className={treeKind === 'avl' ? 'is-on' : ''}
                    onClick={() => setTreeKind('avl')}
                  >
                    AVL 平衡二叉树
                  </button>
                  <button
                    type="button"
                    className={treeKind === 'rb' ? 'is-on' : ''}
                    onClick={() => setTreeKind('rb')}
                  >
                    红黑树 (Red-Black)
                  </button>
                </div>
                <input
                  style={{ width: 250 }}
                  value={treeInput}
                  onChange={(e) => setTreeInput(e.target.value)}
                />
              </div>
              <div className="cs-inline-actions">
                <button
                  type="button"
                  className="cs-pill-btn"
                  disabled={curTreeIdx <= 0}
                  onClick={() => setTreeStepIdx(Math.max(0, curTreeIdx - 1))}
                >
                  上一步
                </button>
                <span className="cs-mono cs-muted">
                  {treeSteps.length
                    ? `${curTreeIdx + 1}/${treeSteps.length}`
                    : '0/0'}
                </span>
                <button
                  type="button"
                  className="cs-primary-btn"
                  disabled={curTreeIdx >= treeSteps.length - 1}
                  onClick={() =>
                    setTreeStepIdx(
                      Math.min(treeSteps.length - 1, curTreeIdx + 1),
                    )
                  }
                >
                  下一步
                </button>
              </div>
            </div>

            {curTree && <p className="cs-explain-box">{curTree.action}</p>}

            <svg viewBox="0 0 580 280" className="cs-topo-svg">
              {curTree?.nodes.map((n) => {
                if (n.parentKey === null) return null;
                const parent = curTree.nodes.find((p) => p.key === n.parentKey);
                if (!parent) return null;
                return (
                  <line
                    key={`e-${n.key}`}
                    x1={parent.x}
                    y1={parent.y}
                    x2={n.x}
                    y2={n.y}
                    className="cs-topo-line"
                  />
                );
              })}
              {curTree?.nodes.map((n) => (
                <g key={n.key} transform={`translate(${n.x}, ${n.y})`}>
                  <circle
                    r={18}
                    className={`cs-tree-node is-${n.color}${n.key === curTree.insertedKey ? ' is-new' : ''}`}
                  />
                  <text
                    y={n.bf !== undefined ? -1 : 4}
                    textAnchor="middle"
                    className={`cs-tree-key is-${n.color}`}
                  >
                    {n.key}
                  </text>
                  {n.bf !== undefined && (
                    <text y={11} textAnchor="middle" className="cs-tree-bf">
                      bf={n.bf > 0 ? `+${n.bf}` : n.bf}
                    </text>
                  )}
                </g>
              ))}
            </svg>
          </section>
        </div>
      )}

      {tab === 'btree' && (
        <div className="cs-alu-grid">
          <section className="cs-card">
            <div className="cs-line-between">
              <div className="cs-inline-actions">
                <div className="cs-segmented">
                  {([3, 4, 5] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={bOrder === m ? 'is-on' : ''}
                      onClick={() => setBOrder(m)}
                    >
                      {m} 阶 B 树 (单节点最多 {m - 1} 键)
                    </button>
                  ))}
                </div>
                <input
                  style={{ width: 250 }}
                  value={bInput}
                  onChange={(e) => setBInput(e.target.value)}
                />
              </div>
              <div className="cs-inline-actions">
                <button
                  type="button"
                  className="cs-pill-btn"
                  disabled={curBIdx <= 0}
                  onClick={() => setBStepIdx(Math.max(0, curBIdx - 1))}
                >
                  上一步
                </button>
                <span className="cs-mono cs-muted">
                  {bSteps.length ? `${curBIdx + 1}/${bSteps.length}` : '0/0'}
                </span>
                <button
                  type="button"
                  className="cs-primary-btn"
                  disabled={curBIdx >= bSteps.length - 1}
                  onClick={() =>
                    setBStepIdx(Math.min(bSteps.length - 1, curBIdx + 1))
                  }
                >
                  下一步
                </button>
              </div>
            </div>
            {curB && (
              <>
                <p className="cs-explain-box">{curB.note}</p>
                <div className="cs-btree-stage">
                  <BTreeNodeView node={curB.root} />
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {tab === 'kmp' && (
        <div className="cs-alu-grid">
          <section className="cs-card">
            <div className="cs-line-between">
              <div className="cs-inline-actions">
                <label className="cs-inline-field">
                  <span>主串 T</span>
                  <input
                    value={kmpText}
                    onChange={(e) => {
                      setKmpText(e.target.value);
                      setKmpStepIdx(0);
                    }}
                  />
                </label>
                <label className="cs-inline-field">
                  <span>模式串 P</span>
                  <input
                    className="cs-short-input"
                    style={{ width: 120 }}
                    value={kmpPat}
                    onChange={(e) => {
                      setKmpPat(e.target.value);
                      setKmpStepIdx(0);
                    }}
                  />
                </label>
                <label className="cs-toggle-chip">
                  <input
                    type="checkbox"
                    checked={useNextval}
                    onChange={(e) => {
                      setUseNextval(e.target.checked);
                      setKmpStepIdx(0);
                    }}
                  />
                  <span>启用 nextval 优化</span>
                </label>
              </div>
              <span
                className={`cs-verdict ${kmpRes.matchIndex >= 0 ? 'is-hit' : 'is-miss'}`}
              >
                {kmpRes.matchIndex >= 0
                  ? `匹配位置 idx=${kmpRes.matchIndex} · 共比较 ${kmpRes.comparisons} 次`
                  : `未匹配 · 共比较 ${kmpRes.comparisons} 次`}
              </span>
            </div>

            {/* next vs nextval table */}
            <table className="cs-truth-table">
              <thead>
                <tr>
                  <th>位序 j (1-based)</th>
                  {kmpPat.split('').map((_, idx) => (
                    <th key={idx}>{idx + 1}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>模式字符 P[j]</td>
                  {kmpPat.split('').map((ch, idx) => (
                    <td key={idx}>
                      <strong>{ch}</strong>
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>next[j]</td>
                  {kmpRes.tables.next.map((v, idx) => (
                    <td key={idx}>{v}</td>
                  ))}
                </tr>
                <tr>
                  <td>nextval[j]</td>
                  {kmpRes.tables.nextval.map((v, idx) => (
                    <td
                      key={idx}
                      className={v !== kmpRes.tables.next[idx] ? 'is-high' : ''}
                    >
                      {v}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>

            <div className="cs-line-between">
              <span className="cs-panel-kicker">
                {curKmp ? curKmp.note : '暂无匹配步骤'}
              </span>
              <div className="cs-inline-actions">
                <button
                  type="button"
                  className="cs-pill-btn"
                  disabled={curKmpIdx <= 0}
                  onClick={() => setKmpStepIdx(Math.max(0, curKmpIdx - 1))}
                >
                  上一步
                </button>
                <span className="cs-mono cs-muted">
                  {kmpRes.steps.length
                    ? `${curKmpIdx + 1}/${kmpRes.steps.length}`
                    : '0/0'}
                </span>
                <button
                  type="button"
                  className="cs-primary-btn"
                  disabled={curKmpIdx >= kmpRes.steps.length - 1}
                  onClick={() =>
                    setKmpStepIdx(
                      Math.min(kmpRes.steps.length - 1, curKmpIdx + 1),
                    )
                  }
                >
                  下一步
                </button>
              </div>
            </div>

            {curKmp && (
              <div className="cs-kmp-stage">
                <div className="cs-kmp-row">
                  <span className="cs-win-lbl">主串 T</span>
                  <div className="cs-bit-row">
                    {kmpText.split('').map((ch, idx) => (
                      <div
                        key={idx}
                        className={`cs-bit-cell${idx === curKmp.textIdx ? (curKmp.matched ? ' is-frac is-one' : ' is-sign is-one') : ''}`}
                      >
                        <span className="cs-bit-idx">{idx}</span>
                        <strong>{ch}</strong>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="cs-kmp-row">
                  <span className="cs-win-lbl">模式 P</span>
                  <div
                    className="cs-bit-row"
                    style={{
                      paddingLeft:
                        Math.max(0, curKmp.textIdx - curKmp.patIdx) * 29,
                    }}
                  >
                    {kmpPat.split('').map((ch, idx) => (
                      <div
                        key={idx}
                        className={`cs-bit-cell${idx === curKmp.patIdx ? (curKmp.matched ? ' is-frac is-one' : ' is-sign is-one') : ''}`}
                      >
                        <span className="cs-bit-idx">{idx + 1}</span>
                        <strong>{ch}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'hash' && (
        <div className="cs-alu-grid">
          <section className="cs-card">
            <div className="cs-line-between">
              <div className="cs-inline-actions">
                <label className="cs-inline-field">
                  <span>关键字序列</span>
                  <input
                    style={{ width: 250 }}
                    value={hashInput}
                    onChange={(e) => setHashInput(e.target.value)}
                  />
                </label>
                <label className="cs-inline-field">
                  <span>表长 m</span>
                  <input
                    type="number"
                    className="cs-short-input"
                    min={7}
                    max={23}
                    value={hashSize}
                    onChange={(e) => setHashSize(Number(e.target.value) || 11)}
                  />
                </label>
                <label className="cs-inline-field">
                  <span>模数 p (H=k%p)</span>
                  <input
                    type="number"
                    className="cs-short-input"
                    min={5}
                    max={23}
                    value={hashMod}
                    onChange={(e) => setHashMod(Number(e.target.value) || 7)}
                  />
                </label>
              </div>
            </div>

            <div className="cs-card-pair">
              <div className="cs-card">
                <div className="cs-line-between">
                  <strong>开放寻址 · 线性探测法</strong>
                  <span className="cs-badge">
                    ASL成功={hashRes.linear.aslSuccess.toFixed(2)} · ASL失败=
                    {hashRes.linear.aslFail.toFixed(2)}
                  </span>
                </div>
                <div className="cs-bit-row">
                  {hashRes.linear.slots.map((val, idx) => (
                    <div
                      key={idx}
                      className={`cs-bit-cell${val !== null ? ' is-exp' : ''}`}
                      style={{ minWidth: 42 }}
                    >
                      <span className="cs-bit-idx">[{idx}]</span>
                      <strong>{val ?? '—'}</strong>
                      <span className="cs-bit-idx">
                        {val !== null ? `${hashRes.linear.probes[val]}次` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="cs-card">
                <div className="cs-line-between">
                  <strong>链地址法 (拉链法)</strong>
                  <span className="cs-badge">
                    ASL成功={hashRes.chaining.aslSuccess.toFixed(2)} · ASL失败=
                    {hashRes.chaining.aslFail.toFixed(2)}
                  </span>
                </div>
                <div className="cs-step-list">
                  {hashRes.chaining.buckets.map((bucket, idx) => (
                    <div key={idx} className="cs-chain-row">
                      <span className="cs-badge">[{idx}]</span>
                      <span className="cs-mono">
                        {bucket.length > 0 ? bucket.join(' → ') : 'NULL'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {tab === 'aoe' && (
        <div className="cs-alu-grid">
          <section className="cs-card">
            <div className="cs-line-between">
              <strong>AOE 网拓扑排序与关键路径 (ve / vl / e / l)</strong>
              <div className="cs-inline-actions">
                <span className="cs-badge">
                  拓扑序列：{aoeRes.topoOrder.join(' → ')}
                </span>
                <span className="cs-verdict is-hit">
                  最短工期 = {aoeRes.projectDuration} · 关键活动 ={' '}
                  {aoeRes.criticalEdges.join(', ')}
                </span>
                <button
                  type="button"
                  className="cs-pill-btn"
                  onClick={() =>
                    setAoeEdges(DEFAULT_AOE_EDGES.map((e) => ({ ...e })))
                  }
                >
                  恢复默认权值
                </button>
              </div>
            </div>

            <div className="cs-card-pair">
              <div className="cs-card">
                <strong>事件顶点最早/最迟时间 (ve / vl)</strong>
                <table className="cs-data-table">
                  <thead>
                    <tr>
                      <th>事件顶点</th>
                      <th>最早 ve(k)</th>
                      <th>最迟 vl(k)</th>
                      <th>余量</th>
                    </tr>
                  </thead>
                  <tbody>
                    {DEFAULT_AOE_NODES.map((v) => {
                      const slack = aoeRes.vl[v] - aoeRes.ve[v];
                      return (
                        <tr key={v} className={slack === 0 ? 'is-current' : ''}>
                          <td className="cs-mono">
                            <strong>{v}</strong>
                          </td>
                          <td className="cs-mono">{aoeRes.ve[v]}</td>
                          <td className="cs-mono">{aoeRes.vl[v]}</td>
                          <td className="cs-mono">{slack}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="cs-card">
                <strong>活动边最早/最迟时间 (改权值实时重算关键路径)</strong>
                <table className="cs-data-table">
                  <thead>
                    <tr>
                      <th>活动</th>
                      <th>弧</th>
                      <th>权值</th>
                      <th>e(i)</th>
                      <th>l(i)</th>
                      <th>状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {aoeRes.activities.map((act, idx) => (
                      <tr
                        key={act.id}
                        className={act.critical ? 'is-current' : ''}
                      >
                        <td className="cs-mono">{act.id}</td>
                        <td className="cs-mono">
                          {act.from}→{act.to}
                        </td>
                        <td>
                          <input
                            type="number"
                            className="cs-table-num"
                            min={1}
                            max={20}
                            value={act.weight}
                            onChange={(e) => {
                              const w = Math.max(
                                1,
                                Number(e.target.value) || 1,
                              );
                              setAoeEdges((prev) =>
                                prev.map((ed, i) =>
                                  i === idx ? { ...ed, weight: w } : ed,
                                ),
                              );
                            }}
                          />
                        </td>
                        <td className="cs-mono">{act.e}</td>
                        <td className="cs-mono">{act.l}</td>
                        <td>
                          {act.critical ? (
                            <span className="cs-verdict is-hit">关键活动</span>
                          ) : (
                            <span className="cs-muted">余 {act.slack}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

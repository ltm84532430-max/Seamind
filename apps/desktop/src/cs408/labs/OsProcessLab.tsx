import { useMemo, useState } from 'react';
import {
  createProducerConsumerState,
  DEFAULT_BANKERS_INPUT,
  DEFAULT_OS_PROCESSES,
  runBankersSafety,
  simulateCpuScheduling,
  stepSyncThread,
  tryBankersRequest,
  type BankersInput,
  type ProcessSpec,
  type SchedAlgo,
} from '../engines/os-sim';

type SubTab = 'sched' | 'pv' | 'banker';

const PID_COLORS: Record<string, string> = {
  P1: '#3b82f6',
  P2: '#10b981',
  P3: '#f59e0b',
  P4: '#8b5cf6',
  P5: '#ec4899',
  IDLE: '#94a3b8',
};

export function OsProcessLab() {
  const [subTab, setSubTab] = useState<SubTab>('sched');

  // CPU Scheduling state
  const [procs, setProcs] = useState<ProcessSpec[]>(() =>
    DEFAULT_OS_PROCESSES.map((p) => ({ ...p })),
  );
  const [algo, setAlgo] = useState<SchedAlgo>('RR');
  const [quantum, setQuantum] = useState(2);

  // PV Semaphore concurrency state
  const [syncState, setSyncState] = useState(() =>
    createProducerConsumerState('deadlock-bug'),
  );

  // Banker's algorithm state
  const [banker, setBanker] = useState<BankersInput>(DEFAULT_BANKERS_INPUT);
  const [reqProc, setReqProc] = useState(1);
  const [reqVec, setReqVec] = useState([1, 0, 2]);
  const [reqMsg, setReqMsg] = useState('');

  const sched = useMemo(
    () => simulateCpuScheduling(procs, algo, quantum),
    [procs, algo, quantum],
  );
  const safety = useMemo(() => runBankersSafety(banker), [banker]);

  function updateProc(idx: number, patch: Partial<ProcessSpec>) {
    setProcs((prev) =>
      prev.map((p, i) => (i === idx ? { ...p, ...patch } : p)),
    );
  }

  return (
    <div className="cs-scroll-stage">
      <div className="cs-subbar">
        <div className="cs-segmented">
          <button
            type="button"
            className={subTab === 'sched' ? 'is-on' : ''}
            onClick={() => setSubTab('sched')}
          >
            CPU 进程调度甘特图
          </button>
          <button
            type="button"
            className={subTab === 'pv' ? 'is-on' : ''}
            onClick={() => setSubTab('pv')}
          >
            PV 信号量并发交错 / 死锁复现
          </button>
          <button
            type="button"
            className={subTab === 'banker' ? 'is-on' : ''}
            onClick={() => setSubTab('banker')}
          >
            银行家算法安全性推演
          </button>
        </div>

        {subTab === 'sched' && (
          <div className="cs-toolbar-right">
            <div className="cs-segmented">
              {(['FCFS', 'SJF', 'SRTF', 'RR', 'PRIORITY'] as SchedAlgo[]).map(
                (a) => (
                  <button
                    key={a}
                    type="button"
                    className={algo === a ? 'is-on' : ''}
                    onClick={() => setAlgo(a)}
                  >
                    {a}
                  </button>
                ),
              )}
            </div>
            {algo === 'RR' && (
              <label className="cs-inline-field">
                <span>时间片 q</span>
                <input
                  type="number"
                  className="cs-short-input"
                  min={1}
                  max={10}
                  value={quantum}
                  onChange={(e) =>
                    setQuantum(Math.max(1, Number(e.target.value) || 1))
                  }
                />
              </label>
            )}
          </div>
        )}
      </div>

      {subTab === 'sched' && (
        <div className="cs-alu-grid">
          <div className="cs-kv-grid is-4">
            <div className="cs-kv cs-card">
              <span>平均周转时间</span>
              <strong>{sched.avgTurnaround.toFixed(2)}</strong>
            </div>
            <div className="cs-kv cs-card">
              <span>平均带权周转</span>
              <strong>{sched.avgWeightedTurnaround.toFixed(2)}</strong>
            </div>
            <div className="cs-kv cs-card">
              <span>平均等待时间</span>
              <strong>{sched.avgWaiting.toFixed(2)}</strong>
            </div>
            <div className="cs-kv cs-card">
              <span>平均响应时间</span>
              <strong>{sched.avgResponse.toFixed(2)}</strong>
            </div>
          </div>

          {/* Visual Gantt Bar */}
          <section className="cs-card">
            <strong>CPU 调度甘特图（总时长 {sched.totalTime}）</strong>
            <div className="cs-gantt-bar">
              {sched.slices.map((s, idx) => {
                const pct =
                  sched.totalTime > 0
                    ? ((s.end - s.start) / sched.totalTime) * 100
                    : 0;
                return (
                  <div
                    key={idx}
                    className="cs-gantt-slice"
                    style={{
                      width: `${pct}%`,
                      background: PID_COLORS[s.pid] ?? '#6366f1',
                    }}
                    title={`${s.pid}: [${s.start}, ${s.end})`}
                  >
                    <strong>{s.pid}</strong>
                    <small>
                      {s.start}–{s.end}
                    </small>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Editable Process Table + Metrics */}
          <section className="cs-card">
            <div className="cs-line-between">
              <strong>
                进程参数与运行指标（可直接改到达/服务时间实时重算）
              </strong>
              <button
                type="button"
                className="cs-pill-btn"
                onClick={() =>
                  setProcs(DEFAULT_OS_PROCESSES.map((p) => ({ ...p })))
                }
              >
                恢复默认
              </button>
            </div>
            <table className="cs-data-table">
              <thead>
                <tr>
                  <th>进程</th>
                  <th>到达时间</th>
                  <th>服务时间</th>
                  <th>优先级 (小高)</th>
                  <th>完成</th>
                  <th>周转</th>
                  <th>带权周转</th>
                  <th>等待</th>
                </tr>
              </thead>
              <tbody>
                {procs.map((p, idx) => {
                  const m = sched.metrics.find((x) => x.pid === p.pid);
                  return (
                    <tr key={p.pid}>
                      <td>
                        <strong className="cs-mono">{p.pid}</strong>
                      </td>
                      <td>
                        <input
                          type="number"
                          className="cs-table-num"
                          min={0}
                          max={30}
                          value={p.arrival}
                          onChange={(e) =>
                            updateProc(idx, {
                              arrival: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          className="cs-table-num"
                          min={1}
                          max={20}
                          value={p.burst}
                          onChange={(e) =>
                            updateProc(idx, {
                              burst: Math.max(1, Number(e.target.value) || 1),
                            })
                          }
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          className="cs-table-num"
                          min={1}
                          max={9}
                          value={p.priority}
                          onChange={(e) =>
                            updateProc(idx, {
                              priority: Math.max(
                                1,
                                Number(e.target.value) || 1,
                              ),
                            })
                          }
                        />
                      </td>
                      <td className="cs-mono">{m?.finish ?? '—'}</td>
                      <td className="cs-mono">{m?.turnaround ?? '—'}</td>
                      <td className="cs-mono">
                        {m ? m.weightedTurnaround.toFixed(2) : '—'}
                      </td>
                      <td className="cs-mono">{m?.waiting ?? '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {subTab === 'pv' && (
        <div className="cs-alu-grid">
          <section className="cs-card">
            <div className="cs-line-between">
              <div className="cs-segmented">
                <button
                  type="button"
                  className={syncState.mode === 'deadlock-bug' ? 'is-on' : ''}
                  onClick={() =>
                    setSyncState(createProducerConsumerState('deadlock-bug'))
                  }
                >
                  错误 P 顺序（亲手复现死锁）
                </button>
                <button
                  type="button"
                  className={syncState.mode === 'safe' ? 'is-on' : ''}
                  onClick={() =>
                    setSyncState(createProducerConsumerState('safe'))
                  }
                >
                  正确 PV 顺序（先同步后互斥）
                </button>
              </div>
              <div className="cs-inline-actions">
                {Object.entries(syncState.semaphores).map(([k, v]) => (
                  <span
                    key={k}
                    className={`cs-verdict ${v < 0 ? 'is-miss' : 'is-hit'}`}
                  >
                    {k} = {v}
                  </span>
                ))}
                <span className="cs-badge">
                  缓冲槽 [{syncState.buffer.length}/{syncState.capacity}]
                </span>
              </div>
            </div>

            {syncState.deadlocked && (
              <div className="cs-error-banner">
                检测到死锁
                (Deadlock)：所有线程全部阻塞，无法继续推进！点击上方切换为「正确
                PV 顺序」对比。
              </div>
            )}

            <div className="cs-card-pair">
              {syncState.threads.map((th) => (
                <div key={th.id} className="cs-card">
                  <div className="cs-line-between">
                    <strong>{th.name}</strong>
                    <div className="cs-inline-actions">
                      <span
                        className={`cs-verdict ${th.status === 'blocked' ? 'is-miss' : 'is-hit'}`}
                      >
                        {th.status === 'blocked'
                          ? `阻塞 (${th.waitingOn})`
                          : '就绪'}
                      </span>
                      <button
                        type="button"
                        className="cs-primary-btn"
                        disabled={th.status === 'blocked'}
                        onClick={() =>
                          setSyncState((prev) => stepSyncThread(prev, th.id))
                        }
                      >
                        单步执行
                      </button>
                    </div>
                  </div>
                  <div className="cs-code-lines">
                    {th.instructions.map((line, idx) => (
                      <div
                        key={idx}
                        className={`cs-code-line${th.pc === idx ? ' is-current' : ''}`}
                      >
                        <span>{th.pc === idx ? '▶' : ' '}</span>
                        <code>{line}</code>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="cs-step-list">
              <div className="cs-panel-kicker">内核调度与信号量日志</div>
              {syncState.log.map((l, i) => (
                <div key={i} className="cs-step-item">
                  <span>{l}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {subTab === 'banker' && (
        <div className="cs-alu-grid">
          <section className="cs-card">
            <div className="cs-line-between">
              <strong>银行家算法 · 系统资源与安全序列校验</strong>
              <span
                className={`cs-verdict ${safety.safe ? 'is-hit' : 'is-miss'}`}
              >
                {safety.safe ? '✓ 安全状态' : '✕ 不安全状态'}
              </span>
            </div>
            <p className="cs-explain-box">{safety.reason}</p>

            <div className="cs-line-between">
              <div className="cs-inline-actions">
                <span className="cs-panel-kicker">试探资源请求：</span>
                <select
                  value={reqProc}
                  onChange={(e) => setReqProc(Number(e.target.value))}
                >
                  {banker.processes.map((pid, i) => (
                    <option key={pid} value={i}>
                      {pid}
                    </option>
                  ))}
                </select>
                {banker.resources.map((r, j) => (
                  <label key={r} className="cs-inline-field">
                    <span>{r}</span>
                    <input
                      type="number"
                      className="cs-table-num"
                      min={0}
                      max={9}
                      value={reqVec[j]}
                      onChange={(e) => {
                        const v = Math.max(0, Number(e.target.value) || 0);
                        setReqVec((prev) =>
                          prev.map((x, idx) => (idx === j ? v : x)),
                        );
                      }}
                    />
                  </label>
                ))}
                <button
                  type="button"
                  className="cs-primary-btn"
                  onClick={() => {
                    const res = tryBankersRequest(banker, reqProc, reqVec);
                    setReqMsg(res.message);
                  }}
                >
                  校验试探分配
                </button>
                <button
                  type="button"
                  className="cs-pill-btn"
                  onClick={() => {
                    setBanker(DEFAULT_BANKERS_INPUT);
                    setReqMsg('');
                  }}
                >
                  重置
                </button>
              </div>
              <span className="cs-mono cs-badge">
                Available = [{banker.available.join(', ')}]
              </span>
            </div>
            {reqMsg && <p className="cs-explain-box">{reqMsg}</p>}

            <table className="cs-data-table">
              <thead>
                <tr>
                  <th>进程</th>
                  <th>Max (A, B, C)</th>
                  <th>Allocation (A, B, C)</th>
                  <th>Need = Max − Alloc</th>
                </tr>
              </thead>
              <tbody>
                {banker.processes.map((pid, i) => (
                  <tr key={pid}>
                    <td className="cs-mono">
                      <strong>{pid}</strong>
                    </td>
                    <td className="cs-mono">[{banker.max[i].join(', ')}]</td>
                    <td className="cs-mono">
                      [{banker.allocation[i].join(', ')}]
                    </td>
                    <td className="cs-mono">[{safety.need[i].join(', ')}]</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {safety.steps.length > 0 && (
              <table className="cs-data-table">
                <thead>
                  <tr>
                    <th>安全序列步</th>
                    <th>选中进程</th>
                    <th>Need</th>
                    <th>分配前 Work</th>
                    <th>释放后 Work + Alloc</th>
                  </tr>
                </thead>
                <tbody>
                  {safety.steps.map((st, idx) => (
                    <tr key={st.pid}>
                      <td className="cs-mono">#{idx + 1}</td>
                      <td className="cs-mono">
                        <strong>{st.pid}</strong>
                      </td>
                      <td className="cs-mono">[{st.need.join(', ')}]</td>
                      <td className="cs-mono">[{st.workBefore.join(', ')}]</td>
                      <td className="cs-mono">[{st.workAfter.join(', ')}]</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

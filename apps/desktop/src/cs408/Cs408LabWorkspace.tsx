import { useEffect, useRef, useState } from 'react';
import {
  CS408_LABS,
  CS408_SUBJECTS,
  type Cs408LabId,
  type Cs408SubjectId,
} from './cs408-types';
import { registerCs408Runtime } from './cs408-runtime';
import { LogicGateLab } from './labs/LogicGateLab';
import { AluIeee754Lab } from './labs/AluIeee754Lab';
import { CpuPipelineLab } from './labs/CpuPipelineLab';
import { CacheSimLab } from './labs/CacheSimLab';
import { MiniInternetLab } from './labs/MiniInternetLab';
import { NetLinkLab } from './labs/NetLinkLab';
import { NetRoutingLab } from './labs/NetRoutingLab';
import { NetTcpLab } from './labs/NetTcpLab';
import { NetCaptureLab } from './labs/NetCaptureLab';
import { OsProcessLab } from './labs/OsProcessLab';
import { OsMemoryDiskLab } from './labs/OsMemoryDiskLab';
import { DsTreeGraphLab } from './labs/DsTreeGraphLab';
import { CompilerVmLab } from './labs/CompilerVmLab';
import './cs408-lab.css';

export interface Cs408LabWorkspaceProps {
  active: boolean;
  initialLabId?: Cs408LabId;
  initialSubject?: Cs408SubjectId;
  onClose: () => void;
  onOpenStudio?: () => void;
}

const COMPACT_SUBJECT_LABEL: Record<Cs408SubjectId, string> = {
  co: '组原',
  cn: '计网',
  os: '系统',
  ds: '算构',
  cc: '编译',
};

export function Cs408LabWorkspace({
  initialLabId,
  initialSubject,
  onClose,
  onOpenStudio,
}: Cs408LabWorkspaceProps) {
  const [subject, setSubject] = useState<Cs408SubjectId>(
    initialSubject ?? 'co',
  );
  const [labId, setLabId] = useState<Cs408LabId>(initialLabId ?? 'logic-gates');
  const stateRef = useRef({ subject, labId });
  stateRef.current = { subject, labId };

  useEffect(() => {
    if (initialSubject) {
      setSubject(initialSubject);
      const first = CS408_LABS.find((l) => l.subject === initialSubject);
      if (first && !initialLabId) setLabId(first.id);
    }
    if (initialLabId) {
      setLabId(initialLabId);
      const found = CS408_LABS.find((l) => l.id === initialLabId);
      if (found) setSubject(found.subject);
    }
  }, [initialLabId, initialSubject]);

  useEffect(() => {
    return registerCs408Runtime({
      getActiveLab: () => stateRef.current,
      selectLab: (nextLabId) => {
        setLabId(nextLabId);
        const found = CS408_LABS.find((l) => l.id === nextLabId);
        if (found) setSubject(found.subject);
      },
    });
  }, []);

  const subjectLabs = CS408_LABS.filter((l) => l.subject === subject);

  function chooseSubject(next: Cs408SubjectId) {
    setSubject(next);
    const first = CS408_LABS.find((l) => l.subject === next);
    if (first) setLabId(first.id);
  }

  return (
    <div className="cs408-root" aria-label="408 动手实验室">
      <header className="cs408-topbar">
        <div className="cs408-brand">
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="4" y="4" width="8" height="8" rx="1.4" />
            <rect x="6.4" y="6.4" width="3.2" height="3.2" rx="0.4" />
            <path d="M6 1.8V4M10 1.8V4M6 12v2.2M10 12v2.2M1.8 6H4M1.8 10H4M12 6h2.2M12 10h2.2" />
          </svg>
          <strong>408 实验台</strong>
        </div>

        <nav className="cs408-subjects" aria-label="408 科目分区">
          {CS408_SUBJECTS.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`cs408-subject-btn${subject === s.id ? ' is-on' : ''}`}
              title={`${s.code} · ${s.label}`}
              onClick={() => chooseSubject(s.id)}
            >
              <span className="cs408-subject-code">{s.code}</span>
              <span>{COMPACT_SUBJECT_LABEL[s.id]}</span>
            </button>
          ))}
        </nav>

        <span className="cs-bar-divider" aria-hidden="true" />

        <div className="cs408-lab-tabs" role="tablist" aria-label="科目实验">
          {subjectLabs.map((l) => (
            <button
              key={l.id}
              type="button"
              role="tab"
              aria-selected={labId === l.id}
              className={`cs408-lab-tab${labId === l.id ? ' is-on' : ''}`}
              title={l.subtitle}
              onClick={() => setLabId(l.id)}
            >
              {l.shortTitle}
            </button>
          ))}
        </div>

        <div className="cs408-topbar-right">
          {onOpenStudio && (
            <button
              type="button"
              className="cs-ghost-btn"
              title="在工程思维工坊中绘制架构图"
              onClick={onOpenStudio}
            >
              架构画布
            </button>
          )}
          <button
            type="button"
            className="cs-ghost-btn"
            onClick={onClose}
            title="返回代码编辑器"
          >
            返回源码
          </button>
        </div>
      </header>

      <main className="cs408-stage">
        {labId === 'logic-gates' && <LogicGateLab />}
        {labId === 'alu-ieee754' && <AluIeee754Lab />}
        {labId === 'asm-cpu' && <CpuPipelineLab />}
        {labId === 'cache-sim' && <CacheSimLab />}
        {labId === 'net-mini-internet' && <MiniInternetLab />}
        {labId === 'net-link' && <NetLinkLab />}
        {labId === 'net-routing' && <NetRoutingLab />}
        {labId === 'net-tcp' && <NetTcpLab />}
        {labId === 'net-capture' && <NetCaptureLab />}
        {labId === 'os-process' && <OsProcessLab />}
        {labId === 'os-memory' && <OsMemoryDiskLab />}
        {labId === 'ds-structures' && <DsTreeGraphLab />}
        {labId === 'compiler-vm' && <CompilerVmLab />}
      </main>
    </div>
  );
}

export default Cs408LabWorkspace;

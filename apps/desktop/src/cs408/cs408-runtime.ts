import {
  CS408_LABS,
  CS408_SUBJECTS,
  requestOpenCs408Lab,
  type Cs408LabId,
  type Cs408SubjectId,
} from './cs408-types';

export interface Cs408LivePatch {
  labId: Cs408LabId;
  nonce: number;
  payload: Record<string, unknown>;
}

export interface Cs408RuntimeController {
  getActiveLab: () => { subject: Cs408SubjectId; labId: Cs408LabId };
  selectLab: (labId: Cs408LabId, payload?: Record<string, unknown>) => void;
}

let activeController: Cs408RuntimeController | null = null;
type EdaProjectListener = (project: Record<string, unknown>) => void;
let pendingEdaProject: Record<string, unknown> | null = null;
const edaListeners = new Set<EdaProjectListener>();

export function registerEdaProjectListener(
  listener: EdaProjectListener,
): () => void {
  edaListeners.add(listener);
  if (pendingEdaProject) {
    const queued = pendingEdaProject;
    pendingEdaProject = null;
    listener(queued);
  }
  return () => {
    edaListeners.delete(listener);
  };
}

export function pushEdaProjectToCanvas(project: Record<string, unknown>) {
  openAndPushCs408Lab('logic-gates', { edaMode: 'eda' });
  if (edaListeners.size > 0) {
    edaListeners.forEach((fn) => fn(project));
  } else {
    pendingEdaProject = project;
  }
}

export interface PcapPushPayload {
  pcapBase64: string;
  label: string;
}

type PcapListener = (payload: PcapPushPayload) => void;
let pendingPcap: PcapPushPayload | null = null;
const pcapListeners = new Set<PcapListener>();

export function registerPcapListener(listener: PcapListener): () => void {
  pcapListeners.add(listener);
  if (pendingPcap) {
    const queued = pendingPcap;
    pendingPcap = null;
    listener(queued);
  }
  return () => {
    pcapListeners.delete(listener);
  };
}

export function pushPcapToCaptureLab(pcapBase64: string, label: string) {
  openAndPushCs408Lab('net-capture');
  const payload: PcapPushPayload = { pcapBase64, label };
  if (pcapListeners.size > 0) {
    pcapListeners.forEach((fn) => fn(payload));
  } else {
    pendingPcap = payload;
  }
}

export interface NetLabPushPayload {
  topology: Record<string, unknown>;
  commandResult?: Record<string, unknown>;
}

type NetLabListener = (payload: NetLabPushPayload) => void;
let pendingNetLab: NetLabPushPayload | null = null;
const netLabListeners = new Set<NetLabListener>();

export function registerNetLabListener(listener: NetLabListener): () => void {
  netLabListeners.add(listener);
  if (pendingNetLab) {
    const queued = pendingNetLab;
    pendingNetLab = null;
    listener(queued);
  }
  return () => {
    netLabListeners.delete(listener);
  };
}

export function pushNetLabToCanvas(payload: NetLabPushPayload) {
  openAndPushCs408Lab('net-mini-internet');
  if (netLabListeners.size > 0) {
    netLabListeners.forEach((fn) => fn(payload));
  } else {
    pendingNetLab = payload;
  }
}

export function registerCs408Runtime(
  controller: Cs408RuntimeController,
): () => void {
  activeController = controller;
  return () => {
    if (activeController === controller) {
      activeController = null;
    }
  };
}

export function getCs408Runtime(): Cs408RuntimeController | null {
  return activeController;
}

export function openAndPushCs408Lab(
  labId: Cs408LabId,
  payload?: Record<string, unknown>,
) {
  const meta = CS408_LABS.find((l) => l.id === labId);
  if (activeController) {
    activeController.selectLab(labId, payload);
  }
  requestOpenCs408Lab({
    labId,
    subject: meta?.subject ?? 'co',
    payload,
  });
}

export function buildCs408CatalogSnapshot() {
  return {
    subjects: CS408_SUBJECTS,
    labs: CS408_LABS.map((l) => ({
      id: l.id,
      subject: l.subject,
      title: l.title,
      subtitle: l.subtitle,
      ready: l.ready,
    })),
    activeLab: activeController?.getActiveLab() ?? null,
  };
}

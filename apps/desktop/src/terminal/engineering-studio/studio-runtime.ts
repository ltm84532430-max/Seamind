import { loadRecentIdeProjects } from '../ide/ide-model';
import type { CanvasMode, StudioHost } from './bridge';
import { loadProjectDrafts, saveProjectDrafts } from './drafts';
import {
  blankPlan,
  newDrafts,
  projectKey,
  type Drafts,
  type EngineeringPlan,
} from './model';
import type { ChangeProposal } from './proposals';
import type { LayoutDirection } from './studio-layout';

export const SEAMIND_OPEN_ENGINEERING_STUDIO_EVENT =
  'seamind:open-engineering-studio';

export interface OpenEngineeringStudioEventDetail {
  mode: CanvasMode | 'panel';
  projectRoot?: string;
}

export interface StudioRuntimeController {
  projectKey: string;
  root: string;
  getState: () => Drafts | undefined;
  getPlan: () => EngineeringPlan | undefined;
  getSelectedNodeId: () => string;
  changePlan: (
    fn: (p: EngineeringPlan) => EngineeringPlan,
    field?: string,
  ) => EngineeringPlan | null;
  selectPlan: (id: string, add?: EngineeringPlan, remove?: string) => void;
  undo: (redo?: boolean) => void;
  canUndo: () => boolean;
  openCanvas: (mode: CanvasMode) => void;
  requestLayout: (
    direction: LayoutDirection,
    algorithm: 'layered' | 'elk',
  ) => void;
  requestFit: () => void;
  focusNode: (nodeId: string) => void;
  getHost: () => StudioHost;
  submitCodeProposals: (proposals: ChangeProposal[], summary: string) => void;
}

const controllers = new Map<string, StudioRuntimeController>();
let lastActiveKey: string | null = null;

export function registerStudioRuntime(
  controller: StudioRuntimeController,
): () => void {
  controllers.set(controller.projectKey, controller);
  lastActiveKey = controller.projectKey;
  return () => {
    if (controllers.get(controller.projectKey) === controller) {
      controllers.delete(controller.projectKey);
    }
    if (lastActiveKey === controller.projectKey) {
      const next = [...controllers.keys()].at(-1) ?? null;
      lastActiveKey = next;
    }
  };
}

export function getActiveStudioRuntime(
  projectRoot?: string,
): StudioRuntimeController | null {
  if (projectRoot && projectRoot.trim()) {
    const key = projectKey(projectRoot);
    const exact = controllers.get(key);
    if (exact) return exact;
  }
  if (lastActiveKey) {
    const active = controllers.get(lastActiveKey);
    if (active) return active;
  }
  for (const ctrl of controllers.values()) {
    return ctrl;
  }
  return null;
}

export function resolveStudioProjectRoot(explicitRoot?: string): string {
  if (explicitRoot && explicitRoot.trim()) return explicitRoot.trim();
  const active = getActiveStudioRuntime();
  if (active) return active.root;
  const recent = loadRecentIdeProjects()[0];
  return recent ?? '';
}

export function dispatchOpenEngineeringStudio(
  mode: CanvasMode | 'panel' = 'full',
  projectRoot?: string,
): void {
  const active = getActiveStudioRuntime(projectRoot);
  if (active && mode !== 'panel') {
    active.openCanvas(mode);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<OpenEngineeringStudioEventDetail>(
        SEAMIND_OPEN_ENGINEERING_STUDIO_EVENT,
        { detail: { mode, projectRoot } },
      ),
    );
  }
}

export async function readStudioDraftsLive(projectRoot?: string): Promise<{
  root: string;
  key: string;
  mounted: boolean;
  drafts: Drafts;
  plan: EngineeringPlan;
  controller: StudioRuntimeController | null;
}> {
  const ctrl = getActiveStudioRuntime(projectRoot);
  if (ctrl) {
    const drafts = ctrl.getState() ?? newDrafts();
    const plan =
      drafts.plans.find((p) => p.id === drafts.current) ??
      drafts.plans[0] ??
      blankPlan();
    return {
      root: ctrl.root,
      key: ctrl.projectKey,
      mounted: true,
      drafts,
      plan,
      controller: ctrl,
    };
  }

  const root = resolveStudioProjectRoot(projectRoot);
  const key = projectKey(root);
  let drafts: Drafts;
  try {
    drafts = await loadProjectDrafts(root);
  } catch {
    drafts = newDrafts();
  }
  const plan =
    drafts.plans.find((p) => p.id === drafts.current) ??
    drafts.plans[0] ??
    blankPlan();
  return {
    root,
    key,
    mounted: false,
    drafts,
    plan,
    controller: null,
  };
}

export async function mutateStudioPlanLive(
  fn: (plan: EngineeringPlan) => EngineeringPlan,
  options?: { projectRoot?: string; field?: string },
): Promise<{
  root: string;
  mounted: boolean;
  plan: EngineeringPlan;
  controller: StudioRuntimeController | null;
}> {
  const ctrl = getActiveStudioRuntime(options?.projectRoot);
  if (ctrl) {
    const updated = ctrl.changePlan(fn, options?.field);
    const plan = updated ?? ctrl.getPlan() ?? blankPlan();
    return { root: ctrl.root, mounted: true, plan, controller: ctrl };
  }

  const loaded = await readStudioDraftsLive(options?.projectRoot);
  const nextPlan = fn(loaded.plan);
  if (nextPlan !== loaded.plan) {
    const nextDrafts: Drafts = {
      ...loaded.drafts,
      plans: loaded.drafts.plans.map((p) =>
        p.id === loaded.plan.id ? nextPlan : p,
      ),
    };
    await saveProjectDrafts(loaded.root, nextDrafts).catch(() => undefined);
  }
  return {
    root: loaded.root,
    mounted: false,
    plan: nextPlan,
    controller: null,
  };
}

export async function mutateStudioDraftsLive(
  fn: (drafts: Drafts) => Drafts,
  options?: { projectRoot?: string },
): Promise<{
  root: string;
  mounted: boolean;
  drafts: Drafts;
  plan: EngineeringPlan;
  controller: StudioRuntimeController | null;
}> {
  const loaded = await readStudioDraftsLive(options?.projectRoot);
  const nextDrafts = fn(loaded.drafts);
  const nextPlan =
    nextDrafts.plans.find((p) => p.id === nextDrafts.current) ??
    nextDrafts.plans[0] ??
    blankPlan();

  if (loaded.controller) {
    const existingIds = new Set(loaded.drafts.plans.map((p) => p.id));
    const added = nextDrafts.plans.find((p) => !existingIds.has(p.id));
    const removed = loaded.drafts.plans.find(
      (p) => !nextDrafts.plans.some((np) => np.id === p.id),
    );
    if (added) {
      loaded.controller.selectPlan(nextDrafts.current, added);
    } else if (removed) {
      loaded.controller.selectPlan(nextDrafts.current, undefined, removed.id);
    } else if (nextDrafts.current !== loaded.drafts.current) {
      loaded.controller.selectPlan(nextDrafts.current);
    } else {
      loaded.controller.changePlan(() => nextPlan);
    }
    return {
      root: loaded.root,
      mounted: true,
      drafts: loaded.controller.getState() ?? nextDrafts,
      plan: loaded.controller.getPlan() ?? nextPlan,
      controller: loaded.controller,
    };
  }

  await saveProjectDrafts(loaded.root, nextDrafts).catch(() => undefined);
  return {
    root: loaded.root,
    mounted: false,
    drafts: nextDrafts,
    plan: nextPlan,
    controller: null,
  };
}

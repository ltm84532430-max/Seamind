/**
 * OOP Workspace Navigation & Split-Pane Coordinator.
 *
 * Domain controller extracted from `useAppController.ts` to encapsulate active
 * workspace transitions, navigation back/forward history, and split-pane ratios.
 */

export interface WorkspaceRouteEntry {
  workspace: string;
  resourceId?: string | null;
  timestamp: number;
}

export class WorkspaceCoordinator {
  private readonly backStack: WorkspaceRouteEntry[] = [];
  private readonly forwardStack: WorkspaceRouteEntry[] = [];
  private current: WorkspaceRouteEntry;
  private splitEnabled = false;
  private splitRatio = 0.5;

  constructor(
    initialWorkspace: string,
    initialResourceId: string | null = null,
  ) {
    this.current = {
      workspace: initialWorkspace,
      resourceId: initialResourceId,
      timestamp: Date.now(),
    };
  }

  getCurrent(): WorkspaceRouteEntry {
    return this.current;
  }

  navigate(
    workspace: string,
    resourceId: string | null = null,
  ): WorkspaceRouteEntry {
    if (
      this.current.workspace === workspace &&
      (this.current.resourceId ?? null) === resourceId
    ) {
      return this.current;
    }
    this.backStack.push(this.current);
    if (this.backStack.length > 80) this.backStack.shift();
    this.forwardStack.length = 0;
    this.current = { workspace, resourceId, timestamp: Date.now() };
    return this.current;
  }

  back(): WorkspaceRouteEntry | null {
    const prev = this.backStack.pop();
    if (!prev) return null;
    this.forwardStack.push(this.current);
    this.current = prev;
    return this.current;
  }

  forward(): WorkspaceRouteEntry | null {
    const next = this.forwardStack.pop();
    if (!next) return null;
    this.backStack.push(this.current);
    this.current = next;
    return this.current;
  }

  setSplit(
    enabled: boolean,
    ratio?: number,
  ): { enabled: boolean; ratio: number } {
    this.splitEnabled = enabled;
    if (ratio !== undefined && Number.isFinite(ratio)) {
      this.splitRatio = Math.max(0.2, Math.min(0.8, ratio));
    }
    return { enabled: this.splitEnabled, ratio: this.splitRatio };
  }

  getSplit(): { enabled: boolean; ratio: number } {
    return { enabled: this.splitEnabled, ratio: this.splitRatio };
  }
}

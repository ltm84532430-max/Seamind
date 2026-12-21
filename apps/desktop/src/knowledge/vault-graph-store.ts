import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from 'react';
import type { LibrarySnapshot } from '../library/library';
import { libraryApi } from '../library/library-api';
import { buildGraphIndex, type GraphIndex } from './knowledge-graph-index';
import {
  emptyGraphExclusions,
  KnowledgeGraphIndexer,
  type GraphExclusions,
  type GraphIdentityHistory,
  type GraphIndexInput,
} from './knowledge-graph-indexer';
import type { GraphLayoutCache } from './VaultGraphCanvas';
import {
  readRelationshipPlan,
  type PlannedRelationshipNode,
} from './knowledge-relationship-model';

interface VaultGraphSnapshot {
  index: GraphIndex;
  editorNotePaths: ReadonlyMap<string, readonly string[]>;
  sources: ReadonlyMap<string, string>;
  loading: boolean;
  failedPaths: readonly string[];
  exclusions: GraphExclusions;
  plans: readonly PlannedRelationshipNode[];
  showAttachments: boolean;
}

const blank: VaultGraphSnapshot = {
  index: buildGraphIndex([], new Map()),
  editorNotePaths: new Map(),
  sources: new Map(),
  loading: false,
  failedPaths: [],
  exclusions: emptyGraphExclusions,
  plans: [],
  showAttachments: false,
};

function readExclusions(key: string): GraphExclusions {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? 'null');
    const strings = (value: unknown) =>
      Array.isArray(value)
        ? value.filter((part): part is string => typeof part === 'string')
        : [];
    return { folders: strings(stored?.folders), files: strings(stored?.files) };
  } catch {
    return emptyGraphExclusions;
  }
}

export class VaultGraphStore {
  private readonly storageKey: string;
  private readonly identityKey: string;
  private readonly plansKey: string;
  private readonly attachmentKey: string;
  private snapshot: VaultGraphSnapshot;
  private readonly subscribers = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private upcoming?: GraphIndexInput;
  private layouts = new Map<string, GraphLayoutCache>();
  private readonly indexer: KnowledgeGraphIndexer;

  constructor(rootPath: string | null) {
    this.storageKey = `seamind.vault-graph.exclusions.v1:${rootPath ?? ''}`;
    this.identityKey = `seamind.vault-graph.identities.v1:${rootPath ?? ''}`;
    this.plansKey = `seamind.relationship-plan.v1:${rootPath ?? ''}`;
    this.attachmentKey = `seamind.vault-graph.attachments.v1:${rootPath ?? ''}`;
    let history: GraphIdentityHistory | undefined;
    let showAttachments = false;
    try {
      const stored = JSON.parse(
        localStorage.getItem(this.identityKey) ?? 'null',
      );
      if (Array.isArray(stored?.files) && Array.isArray(stored?.aliases))
        history = stored;
      showAttachments = localStorage.getItem(this.attachmentKey) === 'true';
    } catch {
      /* best-effort; ignore */
    }
    const readMarkdown = (relativePaths: string[]) =>
      libraryApi.readGraphMarkdown({ rootPath: rootPath ?? '', relativePaths });
    try {
      this.indexer = new KnowledgeGraphIndexer(readMarkdown, history);
    } catch {
      this.indexer = new KnowledgeGraphIndexer(readMarkdown);
    }
    this.snapshot = {
      ...blank,
      exclusions: readExclusions(this.storageKey),
      loading: Boolean(rootPath),
      plans: readRelationshipPlan(this.plansKey),
      showAttachments,
    };
  }

  getSnapshot = () => this.snapshot;

  layout(key: string): GraphLayoutCache {
    let layout = this.layouts.get(key);
    if (!layout) {
      layout = { points: new Map() };
      this.layouts.set(key, layout);
      if (this.layouts.size > 48) {
        const oldest = this.layouts.keys().next().value;
        if (oldest) this.layouts.delete(oldest);
      }
    }
    return layout;
  }

  subscribe = (callback: () => void) => {
    this.subscribers.add(callback);
    return () => {
      this.subscribers.delete(callback);
    };
  };

  private publish(snapshot: VaultGraphSnapshot) {
    this.snapshot = snapshot;
    for (const callback of this.subscribers) callback();
  }

  schedule(input: GraphIndexInput) {
    this.upcoming = input;
    this.cancel();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.publish({ ...this.snapshot, loading: true });
      void this.indexer
        .update({ ...input, exclusions: this.snapshot.exclusions })
        .then((result) => {
          if (!result) return;
          try {
            localStorage.setItem(
              this.identityKey,
              JSON.stringify(this.indexer.identityHistory()),
            );
          } catch {
            /* best-effort; ignore */
          }
          this.publish({ ...this.snapshot, ...result, loading: false });
        });
    }, 120);
  }

  cancel = () => {
    clearTimeout(this.timer);
    this.indexer.cancel();
  };

  setExclusions = (exclusions: GraphExclusions) => {
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(exclusions));
    } catch {
      /* best-effort; ignore */
    }
    this.publish({ ...this.snapshot, exclusions });
    this.retry();
  };

  setAttachments = (showAttachments: boolean) => {
    try {
      localStorage.setItem(this.attachmentKey, String(showAttachments));
    } catch {
      /* best-effort; ignore */
    }
    this.publish({ ...this.snapshot, showAttachments });
  };

  addPlan = (plan: PlannedRelationshipNode) => {
    const plans = [...this.snapshot.plans, plan];
    try {
      localStorage.setItem(this.plansKey, JSON.stringify(plans));
    } catch {
      /* best-effort; ignore */
    }
    this.publish({ ...this.snapshot, plans });
  };

  retry = () => {
    if (this.upcoming) this.schedule(this.upcoming);
  };
}

export function useVaultGraphStore(
  snapshot: LibrarySnapshot | null,
  drafts: GraphIndexInput['drafts'],
) {
  const root = snapshot?.rootPath ?? null;
  const store = useMemo(() => new VaultGraphStore(root), [root]);
  useEffect(() => {
    if (snapshot?.rootPath)
      store.schedule({
        documents: snapshot.documents,
        files: snapshot.graphFiles,
        drafts,
      });
    return store.cancel;
  }, [drafts, snapshot, store]);
  return store;
}

export const VaultGraphContext = createContext<VaultGraphStore | null>(null);
export const VaultReadingVisibleContext = createContext(true);
const getBlank = () => blank;
const subscribeBlank = () => () => {};

export function useVaultGraph(enabled = true) {
  const store = useContext(VaultGraphContext);
  const subscribed = enabled ? store : null;
  const snapshot = useSyncExternalStore(
    subscribed?.subscribe ?? subscribeBlank,
    subscribed?.getSnapshot ?? getBlank,
  );
  return { store, ...snapshot };
}

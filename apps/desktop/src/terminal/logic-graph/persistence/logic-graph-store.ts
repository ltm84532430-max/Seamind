import {
  makeLogicGraphOwnerKey,
  makeLogicGraphStorageKey,
  parseLogicGraphOwnerKey,
  type CodeLogicGraphDocument,
  type CodeLogicGraphScope,
  type CodeLogicOwnerKind,
} from '../domain/types';
import { normalizeLogicGraphDocument } from '../algorithms/cpg-view-projector';
import {
  getCachedCodeLabLogicGraphs,
  isCodeLabIdbActive,
  setCachedCodeLabLogicGraphs,
} from '../../codelab-storage-engine';

/* ==========================================================================
   Code Logic Graph — Scoped Foreign-Key Sidecar Store & Cascade Lifecycle
   Supports independent graphs per (owner, scope):
   - file:<id>                    (whole code file)
   - file:<id>::group:<groupId>   (composite analysis block holistic graph)
   - file:<id>::cell:<cellId>     (single cell detail graph)
   Cascade guarantees:
   - Delete source file       -> atomically deletes ALL file:<id>* graphs
   - Delete composite block   -> atomically deletes ::group:<groupId> & child cells
   - Delete single cell       -> atomically deletes ::cell:<cellId>
   - Delete logic graph       -> deletes ONLY that visualization record; source untouched
   - Promote draft -> file    -> migrates ALL draft:<tabId>* graphs seamlessly
   ========================================================================== */

export const CODELAB_LOGIC_GRAPH_STORAGE_KEY =
  'seamind:codelab-logic-graphs:v1';
export const CODELAB_LOGIC_GRAPH_EVENT = 'seamind:codelab-logic-graph-changed';

export interface LogicGraphStoreChangeDetail {
  action: 'upsert' | 'delete' | 'cascade-delete' | 'promote' | 'reconcile';
  ownerKey?: string;
  ownerKeys?: string[];
  ownerPrefix?: string;
  promotedFromPrefix?: string;
  promotedToPrefix?: string;
}

type StoredGraphMap = Record<string, CodeLogicGraphDocument>;

function emitStoreChange(detail: LogicGraphStoreChangeDetail): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<LogicGraphStoreChangeDetail>(CODELAB_LOGIC_GRAPH_EVENT, {
        detail,
      }),
    );
  }
}

export function loadAllLogicGraphs(): StoredGraphMap {
  if (isCodeLabIdbActive()) {
    return getCachedCodeLabLogicGraphs() ?? {};
  }
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(CODELAB_LOGIC_GRAPH_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as StoredGraphMap;
  } catch {
    return {};
  }
}

function writeAllLogicGraphs(map: StoredGraphMap): boolean {
  if (isCodeLabIdbActive()) {
    return setCachedCodeLabLogicGraphs(map);
  }
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(CODELAB_LOGIC_GRAPH_STORAGE_KEY, JSON.stringify(map));
    return true;
  } catch {
    return false;
  }
}

export function getLogicGraphByOwnerKey(
  storageKey: string,
): CodeLogicGraphDocument | null {
  const all = loadAllLogicGraphs();
  const doc = all[storageKey];
  return doc ? normalizeLogicGraphDocument(doc) : null;
}

export function getLogicGraph(
  ownerKind: CodeLogicOwnerKind,
  ownerId: string,
  scope: CodeLogicGraphScope = 'file',
  scopeTargetId?: string | null,
): CodeLogicGraphDocument | null {
  return getLogicGraphByOwnerKey(
    makeLogicGraphStorageKey(ownerKind, ownerId, scope, scopeTargetId),
  );
}

export function hasLogicGraphForFile(fileId: string): boolean {
  const prefix = makeLogicGraphOwnerKey('file', fileId);
  const all = loadAllLogicGraphs();
  return Object.keys(all).some(
    (k) => k === prefix || k.startsWith(`${prefix}::`),
  );
}

export function hasLogicGraphForScope(
  ownerKind: CodeLogicOwnerKind,
  ownerId: string,
  scope: CodeLogicGraphScope,
  scopeTargetId?: string | null,
): boolean {
  return Boolean(getLogicGraph(ownerKind, ownerId, scope, scopeTargetId));
}

export function saveLogicGraph(doc: CodeLogicGraphDocument): boolean {
  const targetId =
    doc.scope === 'group'
      ? doc.scopeGroupId
      : doc.scope === 'cell'
        ? doc.scopeCellId
        : null;
  const storageKey = makeLogicGraphStorageKey(
    doc.ownerKind,
    doc.ownerId,
    doc.scope,
    targetId,
  );
  const all = loadAllLogicGraphs();
  all[storageKey] = {
    ...doc,
    updatedAt: Date.now(),
  };
  const ok = writeAllLogicGraphs(all);
  if (ok) {
    emitStoreChange({ action: 'upsert', ownerKey: storageKey });
  }
  return ok;
}

/**
 * Deletes ONLY the single visualization artifact for `storageKey`.
 * Strictly non-destructive to any source CodeLabSavedFile, composite block, or cell.
 */
export function deleteLogicGraph(storageKey: string): boolean {
  const all = loadAllLogicGraphs();
  if (!(storageKey in all)) return false;
  delete all[storageKey];
  const ok = writeAllLogicGraphs(all);
  if (ok) {
    emitStoreChange({ action: 'delete', ownerKey: storageKey });
  }
  return ok;
}

/**
 * Foreign-key cascade delete invoked atomically when a source CodeLabSavedFile is deleted.
 * Purges the file graph plus every bound composite-block & cell graph for that fileId.
 */
export function cascadeDeleteLogicGraphForFile(fileId: string): boolean {
  const prefix = makeLogicGraphOwnerKey('file', fileId);
  const all = loadAllLogicGraphs();
  const removedKeys: string[] = [];
  for (const key of Object.keys(all)) {
    if (key === prefix || key.startsWith(`${prefix}::`)) {
      delete all[key];
      removedKeys.push(key);
    }
  }
  if (removedKeys.length > 0) {
    writeAllLogicGraphs(all);
  }
  emitStoreChange({
    action: 'cascade-delete',
    ownerPrefix: prefix,
    ownerKey: prefix,
    ownerKeys: removedKeys,
  });
  return removedKeys.length > 0;
}

/**
 * Foreign-key cascade delete when a Composite Analysis Block is deleted:
 * removes its holistic group graph and any single-cell graphs for its child cells.
 */
export function cascadeDeleteLogicGraphForGroup(
  ownerKind: CodeLogicOwnerKind,
  ownerId: string,
  groupId: string,
  childCellIds: readonly string[] = [],
): string[] {
  const all = loadAllLogicGraphs();
  const targets = [
    makeLogicGraphStorageKey(ownerKind, ownerId, 'group', groupId),
    ...childCellIds.map((cid) =>
      makeLogicGraphStorageKey(ownerKind, ownerId, 'cell', cid),
    ),
  ];
  const removed: string[] = [];
  for (const key of targets) {
    if (key in all) {
      delete all[key];
      removed.push(key);
    }
  }
  if (removed.length > 0) {
    writeAllLogicGraphs(all);
  }
  emitStoreChange({
    action: 'cascade-delete',
    ownerKey: targets[0],
    ownerKeys: removed.length > 0 ? removed : targets,
  });
  return removed;
}

/**
 * Foreign-key cascade delete when a single cell is deleted.
 */
export function cascadeDeleteLogicGraphForCell(
  ownerKind: CodeLogicOwnerKind,
  ownerId: string,
  cellId: string,
): boolean {
  const key = makeLogicGraphStorageKey(ownerKind, ownerId, 'cell', cellId);
  const all = loadAllLogicGraphs();
  const existed = key in all;
  if (existed) {
    delete all[key];
    writeAllLogicGraphs(all);
  }
  emitStoreChange({
    action: 'cascade-delete',
    ownerKey: key,
    ownerKeys: [key],
  });
  return existed;
}

/**
 * Cleans up all temporary logic graphs bound to an unsaved draft tab when closed.
 */
export function deleteDraftLogicGraph(tabId: string): boolean {
  const prefix = makeLogicGraphOwnerKey('draft', tabId);
  const all = loadAllLogicGraphs();
  const removed: string[] = [];
  for (const key of Object.keys(all)) {
    if (key === prefix || key.startsWith(`${prefix}::`)) {
      delete all[key];
      removed.push(key);
    }
  }
  if (removed.length === 0) return false;
  const ok = writeAllLogicGraphs(all);
  if (ok) {
    emitStoreChange({
      action: 'cascade-delete',
      ownerPrefix: prefix,
      ownerKeys: removed,
    });
  }
  return ok;
}

/**
 * Losslessly promotes ALL draft graphs (file + composite blocks + cells) for `draftTabId`
 * to the newly persisted `newFileId` in one atomic pass.
 */
export function promoteDraftLogicGraphToFile(
  draftTabId: string,
  newFileId: string,
  newTitle?: string,
): CodeLogicGraphDocument | null {
  const draftPrefix = makeLogicGraphOwnerKey('draft', draftTabId);
  const filePrefix = makeLogicGraphOwnerKey('file', newFileId);
  const all = loadAllLogicGraphs();
  let promotedPrimary: CodeLogicGraphDocument | null = null;
  let promotedAny = false;

  for (const key of Object.keys(all)) {
    if (key !== draftPrefix && !key.startsWith(`${draftPrefix}::`)) continue;
    const suffix = key.slice(draftPrefix.length);
    const nextKey = `${filePrefix}${suffix}`;
    const doc = all[key];
    const promoted: CodeLogicGraphDocument = {
      ...doc,
      ownerKind: 'file',
      ownerId: newFileId,
      title:
        doc.scope === 'file' && newTitle?.trim() ? newTitle.trim() : doc.title,
      updatedAt: Date.now(),
    };
    delete all[key];
    all[nextKey] = promoted;
    promotedAny = true;
    if (doc.scope === 'file' || !promotedPrimary) {
      promotedPrimary = promoted;
    }
  }

  if (promotedAny && writeAllLogicGraphs(all)) {
    emitStoreChange({
      action: 'promote',
      ownerKey: draftPrefix,
      promotedFromPrefix: draftPrefix,
      promotedToPrefix: filePrefix,
    });
  }
  return promotedPrimary;
}

/**
 * Startup referential-integrity sweep: removes any orphan `file:*` graphs (including
 * composite-block & cell scopes) whose parent CodeLabSavedFile no longer exists.
 */
export function reconcileOrphanLogicGraphs(
  validFileIds: ReadonlySet<string>,
): string[] {
  const all = loadAllLogicGraphs();
  const removed: string[] = [];
  for (const key of Object.keys(all)) {
    const parsed = parseLogicGraphOwnerKey(key);
    if (parsed?.ownerKind === 'file' && !validFileIds.has(parsed.ownerId)) {
      delete all[key];
      removed.push(key);
    }
  }
  if (removed.length > 0) {
    writeAllLogicGraphs(all);
    emitStoreChange({ action: 'reconcile', ownerKeys: removed });
  }
  return removed;
}

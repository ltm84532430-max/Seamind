import { useEffect, useRef, useState } from 'react';
import {
  blankPlan,
  newDrafts,
  projectKey,
  type Drafts,
  type EngineeringPlan,
} from './model';

let dbPromise: Promise<IDBDatabase> | undefined;
function database() {
  return (dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open('seamind-engineering', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('projects');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
}
const pending = new Map<string, Drafts>();
async function load(key: string) {
  if (pending.has(key)) return pending.get(key)!;
  const db = await database();
  return new Promise<Drafts>((resolve, reject) => {
    const req = db.transaction('projects').objectStore('projects').get(key);
    req.onsuccess = () =>
      resolve(pending.get(key) ?? req.result ?? newDrafts());
    req.onerror = () => reject(req.error);
  });
}
async function save(key: string, drafts: Drafts) {
  pending.set(key, drafts);
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('projects', 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.objectStore('projects').put(drafts, key);
  });
  if (pending.get(key) === drafts) pending.delete(key);
}
export function useDrafts(root: string) {
  const key = projectKey(root);
  const [state, setState] = useState<Drafts>();
  const [error, setError] = useState('');
  const history = useRef<{
    past: EngineeringPlan[];
    future: EngineeringPlan[];
    field?: string;
  }>({ past: [], future: [] });
  const latest = useRef<Drafts | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);
  const writable = useRef(true);
  useEffect(() => {
    let closed = false;
    void load(key)
      .then((data) => {
        if (!closed) {
          latest.current = data;
          setState(data);
        }
      })
      .catch(() => {
        if (closed) return;
        writable.current = false;
        setError('无法读取本地草稿，本次仅在内存中编辑，请导出 JSON。');
        latest.current = newDrafts();
        setState(latest.current);
      });
    return () => {
      closed = true;
      window.clearTimeout(timer.current);
      if (pending.has(key) && writable.current)
        void save(key, pending.get(key)!).catch(() => {});
    };
  }, [key]);
  function commit(data: Drafts) {
    latest.current = data;
    setState(data);
    if (!writable.current) return;
    pending.set(key, data);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      () =>
        void save(key, data)
          .then(() => setError(''))
          .catch(() => setError('草稿保存失败，请导出 JSON 备份。')),
      260,
    );
  }
  function change(fn: (p: EngineeringPlan) => EngineeringPlan, field?: string) {
    const d = latest.current!;
    const p = d.plans.find((item) => item.id === d.current)!;
    const next = fn(p);
    if (next === p) return;
    const h = history.current;
    if (!field || h.field !== field) {
      h.past.push(p);
      if (h.past.length > 60) h.past.shift();
    }
    h.field = field;
    h.future = [];
    commit({ ...d, plans: d.plans.map((v) => (v === p ? next : v)) });
  }
  function select(id: string, add?: EngineeringPlan, remove?: string) {
    const d = latest.current!;
    const plans = add
      ? [...d.plans, add]
      : d.plans.filter((p) => p.id !== remove);
    if (!plans.length) plans.push(blankPlan());
    history.current = { past: [], future: [] };
    commit({ ...d, plans, current: id || plans[0].id });
  }
  function undo(redo = false) {
    const d = latest.current!,
      h = history.current;
    const target = (redo ? h.future : h.past).pop();
    if (!target) return;
    h.field = undefined;
    const p = d.plans.find((v) => v.id === d.current)!;
    (redo ? h.past : h.future).push(p);
    commit({ ...d, plans: d.plans.map((v) => (v === p ? target : v)) });
  }
  function favorite(id: string) {
    const d = latest.current!;
    commit({
      ...d,
      favorites: d.favorites.includes(id)
        ? d.favorites.filter((k) => k !== id)
        : [...d.favorites, id],
    });
  }
  return {
    state,
    plan: state?.plans.find((p) => p.id === state.current),
    change,
    select,
    undo,
    favorite,
    error,
    canUndo: !!history.current.past.length,
    canRedo: !!history.current.future.length,
  };
}
export type ChangePlan = ReturnType<typeof useDrafts>['change'];
export function download(name: string, data: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob([data], { type: 'text/plain;charset=utf-8' }),
  );
  a.download = name.replace(/[\\/:*?"<>|]/g, '_');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

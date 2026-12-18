/* ==========================================================================
   Python Step-Through Tracer (sys.settrace + Local Tauri Python Kernel)
   - Runs natively in Seamind's local Python kernel (supports numpy/pandas/stdlib)
   - Captures line-by-line Stack frames, cycle-safe reachable Heap graph,
     exact object aliasing via id(obj), stdout deltas, and runtime exceptions.
   - Built-in ListNode / TreeNode / build_list / build_tree helpers (yields to user defs).
   ========================================================================== */

import { terminalApi } from '../../terminal-api';
import {
  loadCustomEnvPaths,
  loadDataLabBaseProfile,
} from '../../terminal-codelab-model';
import { buildCallTreeFromSteps } from '../domain/navigation';
import {
  formatTraceValueForLang,
  type HeapObject,
  type StackFrame,
  type StepThroughTrace,
  type TraceRuntimeError,
  type TraceStep,
} from '../domain/types';

export const PY_TRACE_START_MARKER = '<<<SEAMIND_ST_JSON_START>>>';
export const PY_TRACE_END_MARKER = '<<<SEAMIND_ST_JSON_END>>>';
export const DEFAULT_MAX_TRACE_STEPS = 3000;
export const DEFAULT_MAX_TRACE_JSON_BYTES = 5_500_000;

interface RawPythonTraceStep extends Omit<TraceStep, 'heap'> {
  heap?: Record<string, HeapObject | number>;
}

interface RawPythonTracePayload {
  steps: RawPythonTraceStep[];
  heapPool?: HeapObject[];
  truncated: boolean;
  truncatedReason?: 'steps' | 'bytes' | null;
  error?: TraceRuntimeError | null;
}

/**
 * Generates a self-contained Python `sys.settrace` script that runs `combinedSource`
 * in an isolated namespace and emits a clean JSON trace framed by markers.
 */
export function buildPythonTracerScript(args: {
  combinedSource: string;
  stdin?: string;
  maxSteps?: number;
  maxJsonBytes?: number;
}): string {
  const maxSteps = Math.max(
    50,
    Math.min(5000, args.maxSteps ?? DEFAULT_MAX_TRACE_STEPS),
  );
  const maxJsonBytes = Math.max(
    65_536,
    Math.min(8_000_000, args.maxJsonBytes ?? DEFAULT_MAX_TRACE_JSON_BYTES),
  );
  const encodedSource = JSON.stringify(args.combinedSource);
  const encodedStdin = JSON.stringify(args.stdin ?? '');

  return [
    'def __seamind_run_step_trace__():',
    '    import collections, io, json, sys, types',
    `    __src = ${encodedSource}`,
    `    __stdin_lines = ${encodedStdin}.splitlines()`,
    `    __max_steps = ${maxSteps}`,
    `    __max_json_bytes = ${maxJsonBytes}`,
    '    __stdin_idx = [0]',
    '',
    '    class _StepLimitExceeded(BaseException):',
    '        pass',
    '',
    '    def __safe_repr(val, limit=80):',
    '        try:',
    '            text = repr(val)',
    '        except Exception as exc:',
    '            text = f"<{type(val).__name__}: {exc}>"',
    '        return text[:limit]',
    '',
    '    class ListNode:',
    '        def __init__(self, val=0, next=None):',
    '            self.val = val',
    '            self.next = next',
    '',
    '    class TreeNode:',
    '        def __init__(self, val=0, left=None, right=None):',
    '            self.val = val',
    '            self.left = left',
    '            self.right = right',
    '',
    '    def build_list(vals):',
    '        dummy = ListNode(0)',
    '        cur = dummy',
    '        for v in vals:',
    '            cur.next = ListNode(v)',
    '            cur = cur.next',
    '        return dummy.next',
    '',
    '    def build_tree(vals):',
    '        if not vals:',
    '            return None',
    '        nodes = [None if v is None else TreeNode(v) for v in vals]',
    '        for i, node in enumerate(nodes):',
    '            if node is None:',
    '                continue',
    '            li = 2 * i + 1',
    '            ri = 2 * i + 2',
    '            if li < len(nodes):',
    '                node.left = nodes[li]',
    '            if ri < len(nodes):',
    '                node.right = nodes[ri]',
    '        return nodes[0]',
    '',
    '    def __mock_input(prompt=""):',
    '        if prompt:',
    '            sys.stdout.write(str(prompt))',
    '        if __stdin_idx[0] < len(__stdin_lines):',
    '            line = __stdin_lines[__stdin_idx[0]]',
    '            __stdin_idx[0] += 1',
    '            return line',
    '        return ""',
    '',
    '    __helper_objs = {id(ListNode), id(TreeNode), id(build_list), id(build_tree), id(__mock_input)}',
    '    __id_map = {}',
    '    __id_counter = [0]',
    '',
    '    def __heap_id(obj):',
    '        oid = id(obj)',
    '        if oid not in __id_map:',
    '            __id_counter[0] += 1',
    '            __id_map[oid] = f"h{__id_counter[0]}"',
    '        return __id_map[oid]',
    '',
    '    def __serialize_val(val, heap, depth=0):',
    '        if val is None:',
    '            return {"kind": "null", "label": "None"}',
    '        if isinstance(val, bool):',
    '            return {"kind": "bool", "value": bool(val)}',
    '        if isinstance(val, int):',
    '            return {"kind": "int", "value": int(val)}',
    '        if isinstance(val, float):',
    '            if val != val or val == float("inf") or val == float("-inf"):',
    '                return {"kind": "other", "repr": str(val)}',
    '            return {"kind": "float", "value": float(val)}',
    '        if isinstance(val, str):',
    '            return {"kind": "str", "value": val[:120]}',
    '        if isinstance(val, (types.FunctionType, types.MethodType, types.BuiltinFunctionType)):',
    '            qname = getattr(val, "__qualname__", getattr(val, "__name__", "fn"))',
    '            return {"kind": "fn", "name": f"{qname}()"}',
    '        if isinstance(val, type):',
    '            return {"kind": "class", "name": val.__name__}',
    '        if isinstance(val, types.ModuleType):',
    '            return None',
    '        if depth > 6:',
    '            return {"kind": "other", "repr": __safe_repr(val, 60)}',
    '',
    '        hid = __heap_id(val)',
    '        if hid not in heap:',
    '            # Reserve slot first to guarantee cycle safety',
    '            tname = type(val).__name__',
    '            heap[hid] = {"id": hid, "kind": "object", "typeName": tname}',
    '            try:',
    '                if isinstance(val, (list, tuple, collections.deque)):',
    '                    kind = "tuple" if isinstance(val, tuple) else "list"',
    '                    seq = list(val)',
    '                    items = []',
    '                    for item in seq[:48]:',
    '                        sv = __serialize_val(item, heap, depth + 1)',
    '                        if sv is not None:',
    '                            items.append(sv)',
    '                    heap[hid] = {"id": hid, "kind": kind, "typeName": tname, "items": items, "totalLength": len(seq)}',
    '                elif isinstance(val, (set, frozenset)):',
    '                    seq = list(val)',
    '                    try:',
    '                        seq = sorted(seq, key=lambda x: str(x))',
    '                    except Exception:',
    '                        pass',
    '                    items = []',
    '                    for item in seq[:48]:',
    '                        sv = __serialize_val(item, heap, depth + 1)',
    '                        if sv is not None:',
    '                            items.append(sv)',
    '                    heap[hid] = {"id": hid, "kind": "set", "typeName": tname, "items": items, "totalLength": len(seq)}',
    '                elif isinstance(val, dict):',
    '                    entries = []',
    '                    for k, v in list(val.items())[:48]:',
    '                        sv = __serialize_val(v, heap, depth + 1)',
    '                        if sv is not None:',
    '                            entries.append({"key": str(k), "keyRepr": __safe_repr(k, 40), "value": sv})',
    '                    heap[hid] = {"id": hid, "kind": "dict", "typeName": tname, "entries": entries, "totalLength": len(val)}',
    '                elif hasattr(val, "__dict__"):',
    '                    fields = []',
    '                    for k, v in list(vars(val).items())[:32]:',
    '                        if str(k).startswith("__"):',
    '                            continue',
    '                        sv = __serialize_val(v, heap, depth + 1)',
    '                        if sv is not None:',
    '                            fields.append({"name": str(k), "value": sv})',
    '                    heap[hid] = {"id": hid, "kind": "object", "typeName": f"{tname} object", "fields": fields}',
    '                elif tname == "ndarray" and hasattr(val, "tolist") and hasattr(val, "shape"):',
    '                    raw_list = val.tolist()',
    '                    items = [__serialize_val(x, heap, depth + 1) for x in (raw_list[:32] if isinstance(raw_list, list) else [raw_list])]',
    '                    heap[hid] = {"id": hid, "kind": "ndarray", "typeName": f"ndarray{tuple(val.shape)}", "items": [x for x in items if x], "shape": list(val.shape)}',
    '                else:',
    '                    heap.pop(hid, None)',
    '                    return {"kind": "other", "repr": __safe_repr(val, 80)}',
    '            except Exception:',
    '                heap[hid] = {"id": hid, "kind": "object", "typeName": tname, "fields": [{"name": "repr", "value": {"kind": "other", "repr": __safe_repr(val, 60)}}]}',
    '        return {"kind": "ref", "heapId": hid}',
    '',
    '    __steps = []',
    '    __heap_pool = []',
    '    __heap_pool_map = {}',
    '    __approx_bytes = [0]',
    '    __truncated = [False]',
    '    __truncated_reason = [None]',
    '    __err_obj = [None]',
    '    __prev_line = [None]',
    '    __stdout_buf = io.StringIO()',
    '    __last_stdout_len = [0]',
    '    __call_counter = [0]',
    '    __frame_call_ids = {}',
    '    __active_user_frames = []',
    '    __user_filename = "<seamind_user>"',
    '',
    '    def __dedupe_heap(heap):',
    '        refs = {}',
    '        added_bytes = 0',
    '        for hid, hobj in heap.items():',
    '            hkey = json.dumps(hobj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))',
    '            idx = __heap_pool_map.get(hkey)',
    '            if idx is None:',
    '                idx = len(__heap_pool)',
    '                __heap_pool_map[hkey] = idx',
    '                __heap_pool.append(hobj)',
    '                added_bytes += len(hkey) + 2',
    '            refs[hid] = idx',
    '        return refs, added_bytes',
    '',
    '    def __snapshot_frames(active_frame, ret_val=None):',
    '        heap = {}',
    '        frames_out = []',
    '        for idx, fr in enumerate(__active_user_frames):',
    '            cid = __frame_call_ids.get(id(fr), f"f{idx}")',
    '            fname = "Globals" if fr.f_code.co_name == "<module>" else fr.f_code.co_name',
    '            locals_map = {}',
    '            order = []',
    '            for k, v in list(fr.f_locals.items()):',
    '                if str(k).startswith("__"):',
    '                    continue',
    '                if idx == 0 and id(v) in __helper_objs:',
    '                    continue',
    '                sv = __serialize_val(v, heap, 0)',
    '                if sv is None:',
    '                    continue',
    '                locals_map[str(k)] = sv',
    '                order.append(str(k))',
    '            f_entry = {',
    '                "id": cid,',
    '                "callId": cid,',
    '                "name": fname,',
    '                "depth": idx,',
    '                "isActive": fr is active_frame,',
    '                "locals": locals_map,',
    '                "localOrder": order,',
    '            }',
    '            if fr is active_frame and ret_val is not None:',
    '                sv_ret = __serialize_val(ret_val, heap, 0)',
    '                if sv_ret is not None:',
    '                    f_entry["returnValue"] = sv_ret',
    '            frames_out.append(f_entry)',
    '        return frames_out, heap',
    '',
    '    def __record(event_kind, frame, line_no, ret_val=None, err_info=None, args_summary=None):',
    '        if len(__steps) >= __max_steps:',
    '            __truncated[0] = True',
    '            __truncated_reason[0] = "steps"',
    '            raise _StepLimitExceeded()',
    '        full_out = __stdout_buf.getvalue()',
    '        delta_out = full_out[__last_stdout_len[0]:]',
    '        __last_stdout_len[0] = len(full_out)',
    '        frames_out, heap = __snapshot_frames(frame, ret_val=ret_val)',
    '        heap_refs, pool_added_bytes = __dedupe_heap(heap)',
    '        cid = __frame_call_ids.get(id(frame), "root")',
    '        parent_cid = None',
    '        if len(__active_user_frames) >= 2:',
    '            parent_cid = __frame_call_ids.get(id(__active_user_frames[-2]), "root")',
    '        fname = "Globals" if frame.f_code.co_name == "<module>" else frame.f_code.co_name',
    '        step_obj = {',
    '            "index": len(__steps),',
    '            "event": event_kind,',
    '            "line": int(line_no),',
    '            "funcName": fname,',
    '            "callId": cid,',
    '            "stackDepth": max(0, len(__active_user_frames) - 1),',
    '            "frames": frames_out,',
    '            "heap": heap_refs,',
    '            "stdoutDelta": delta_out,',
    '            "stdoutAll": full_out,',
    '        }',
    '        if __prev_line[0] is not None:',
    '            step_obj["prevLine"] = int(__prev_line[0])',
    '        if parent_cid is not None:',
    '            step_obj["parentCallId"] = parent_cid',
    '        if args_summary is not None:',
    '            step_obj["argsSummary"] = args_summary',
    '        if err_info is not None:',
    '            step_obj["error"] = err_info',
    '        step_bytes = len(json.dumps(step_obj, ensure_ascii=False, separators=(",", ":")))',
    '        if __steps and __approx_bytes[0] + pool_added_bytes + step_bytes > __max_json_bytes:',
    '            __truncated[0] = True',
    '            __truncated_reason[0] = "bytes"',
    '            raise _StepLimitExceeded()',
    '        __approx_bytes[0] += pool_added_bytes + step_bytes',
    '        __steps.append(step_obj)',
    '        __prev_line[0] = int(line_no)',
    '',
    '    def __format_args(frame):',
    '        co = frame.f_code',
    '        arg_names = co.co_varnames[:co.co_argcount]',
    '        parts = []',
    '        for a in arg_names:',
    '            if a == "self":',
    '                continue',
    '            if a in frame.f_locals:',
    '                v = frame.f_locals[a]',
    '                r = __safe_repr(v, 24)',
    '                if len(r) > 22:',
    '                    r = r[:19] + "..."',
    '                parts.append(f"{a}={r}")',
    '        return ", ".join(parts)',
    '',
    '    def __tracer(frame, event, arg):',
    '        if frame.f_code.co_filename != __user_filename:',
    '            return None',
    '        if event == "call":',
    '            if frame.f_code.co_name == "<module>":',
    '                __frame_call_ids[id(frame)] = "root"',
    '                __active_user_frames.append(frame)',
    '            else:',
    '                __call_counter[0] += 1',
    '                __frame_call_ids[id(frame)] = f"c{__call_counter[0]}"',
    '                __active_user_frames.append(frame)',
    '                __record("call", frame, frame.f_lineno, args_summary=__format_args(frame))',
    '            return __tracer',
    '        if event == "line":',
    '            __record("step", frame, frame.f_lineno)',
    '            return __tracer',
    '        if event == "return":',
    '            if frame.f_code.co_name != "<module>":',
    '                __record("return", frame, frame.f_lineno, ret_val=arg)',
    '            else:',
    '                __record("finish", frame, frame.f_lineno)',
    '            if __active_user_frames and __active_user_frames[-1] is frame:',
    '                __active_user_frames.pop()',
    '            return None',
    '        if event == "exception":',
    '            exc_type, exc_val, _tb = arg',
    '            if exc_type is _StepLimitExceeded:',
    '                return None',
    '            err_info = {"type": exc_type.__name__, "message": str(exc_val), "line": int(frame.f_lineno)}',
    '            __err_obj[0] = err_info',
    '            __record("exception", frame, frame.f_lineno, err_info=err_info)',
    '            return None',
    '        return __tracer',
    '',
    '    __ns = {',
    '        "__name__": "__main__",',
    '        "ListNode": ListNode,',
    '        "TreeNode": TreeNode,',
    '        "build_list": build_list,',
    '        "build_tree": build_tree,',
    '        "input": __mock_input,',
    '    }',
    '    __old_stdout = sys.stdout',
    '    try:',
    '        __compiled = compile(__src, __user_filename, "exec")',
    '        sys.stdout = __stdout_buf',
    '        sys.settrace(__tracer)',
    '        exec(__compiled, __ns, __ns)',
    '    except _StepLimitExceeded:',
    '        pass',
    '    except SystemExit as e:',
    '        code_val = e.code',
    '        if code_val not in (None, 0):',
    '            __err_obj[0] = {"type": "SystemExit", "message": str(code_val), "line": int(__prev_line[0] or 1)}',
    '    except SyntaxError as e:',
    '        __err_obj[0] = {"type": "SyntaxError", "message": str(e.msg), "line": int(e.lineno or 1)}',
    '    except Exception as e:',
    '        if __err_obj[0] is None:',
    '            __err_obj[0] = {"type": type(e).__name__, "message": str(e), "line": int(__prev_line[0] or 1)}',
    '    finally:',
    '        sys.settrace(None)',
    '        sys.stdout = __old_stdout',
    '',
    `    print(${JSON.stringify(PY_TRACE_START_MARKER)})`,
    '    print(json.dumps({"steps": __steps, "heapPool": __heap_pool, "truncated": __truncated[0], "truncatedReason": __truncated_reason[0], "error": __err_obj[0]}, ensure_ascii=False, separators=(",", ":")))',
    `    print(${JSON.stringify(PY_TRACE_END_MARKER)})`,
    '',
    '__seamind_run_step_trace__()',
    'del __seamind_run_step_trace__',
  ].join('\n');
}

export function parsePythonTraceOutput(
  stdout: string,
  meta: {
    source: string;
    harness: string;
    combinedSource: string;
    userLineCount: number;
    maxSteps: number;
    durationMs: number;
    stderr?: string;
    kernelError?: string;
  },
): StepThroughTrace {
  const endIdx = stdout.lastIndexOf(PY_TRACE_END_MARKER);
  const startIdx =
    endIdx >= 0
      ? stdout.lastIndexOf(PY_TRACE_START_MARKER, endIdx)
      : stdout.lastIndexOf(PY_TRACE_START_MARKER);

  if (startIdx >= 0 && (endIdx < 0 || endIdx <= startIdx)) {
    throw new Error(
      `Python 追踪输出在传输中被截断（已接收 ${stdout.length} 字符，缺少结束标记）。请减少单步数据结构体积或循环步数后重试。`,
    );
  }
  if (startIdx < 0 || endIdx < 0) {
    const detail = (meta.kernelError || meta.stderr || stdout)
      .trim()
      .slice(-240);
    throw new Error(
      `Python 追踪输出缺少轨迹边界标记${detail ? `：${detail}` : ''}`,
    );
  }

  const rawJson = stdout
    .slice(startIdx + PY_TRACE_START_MARKER.length, endIdx)
    .trim();
  const payload = JSON.parse(rawJson) as RawPythonTracePayload;
  const heapPool = Array.isArray(payload.heapPool) ? payload.heapPool : [];
  const rawSteps = Array.isArray(payload.steps) ? payload.steps : [];

  const steps: TraceStep[] = rawSteps.map((rawStep) => {
    const resolvedHeap: Record<string, HeapObject> = {};
    const stepHeap = rawStep.heap;
    if (stepHeap && typeof stepHeap === 'object') {
      for (const [hid, entry] of Object.entries(stepHeap)) {
        if (typeof entry === 'number') {
          const pooled = heapPool[entry];
          if (pooled) {
            resolvedHeap[hid] = pooled;
          }
        } else if (entry && typeof entry === 'object') {
          resolvedHeap[hid] = entry;
        }
      }
    }
    return {
      ...rawStep,
      heap: resolvedHeap,
    };
  });

  const callTree = buildCallTreeFromSteps(steps, (step) => {
    const active = step.frames.find((f) => f.isActive);
    return active?.returnValue
      ? formatTraceValueForLang(active.returnValue, 'python')
      : undefined;
  });

  return {
    language: 'python',
    source: meta.source,
    harness: meta.harness,
    combinedSource: meta.combinedSource,
    userLineCount: meta.userLineCount,
    steps,
    callTree,
    truncated: Boolean(payload.truncated),
    maxSteps: meta.maxSteps,
    error: payload.error ?? undefined,
    durationMs: meta.durationMs,
  };
}

let cachedStepThroughKernel: {
  kernelId: string;
  pythonPath: string | null;
} | null = null;

async function resolveStepThroughPythonPath(): Promise<string | null> {
  const baseProfile = loadDataLabBaseProfile();
  if (baseProfile.pythonPath && baseProfile.pythonPath !== 'pyodide') {
    return baseProfile.pythonPath;
  }
  const custom = loadCustomEnvPaths();
  const envs = await terminalApi
    .detectPythonEnvs({ extraPaths: custom.pythonPaths })
    .catch(() => []);
  const preferred =
    envs.find((e) => e.hasPandas || e.hasDuckdb) ?? envs[0] ?? null;
  return preferred?.pythonPath ?? null;
}

/**
 * Executes Python code under `sys.settrace` inside a dedicated local Python kernel
 * and returns a complete, scrubbable `StepThroughTrace`.
 */
export async function runPythonStepTrace(args: {
  source: string;
  harness?: string;
  stdin?: string;
  maxSteps?: number;
}): Promise<StepThroughTrace> {
  const startedAt = performance.now();
  const source = args.source ?? '';
  const harness = (args.harness ?? '').trim();
  const userLineCount = source.split('\n').length;
  const combinedSource = harness ? `${source}\n${harness}` : source;
  const maxSteps = args.maxSteps ?? DEFAULT_MAX_TRACE_STEPS;

  const pythonPath = await resolveStepThroughPythonPath();
  const script = buildPythonTracerScript({
    combinedSource,
    stdin: args.stdin,
    maxSteps,
  });

  if (
    cachedStepThroughKernel &&
    cachedStepThroughKernel.pythonPath !== pythonPath
  ) {
    await terminalApi
      .closePythonKernel({ kernelId: cachedStepThroughKernel.kernelId })
      .catch(() => undefined);
    cachedStepThroughKernel = null;
  }

  if (!cachedStepThroughKernel) {
    const kernelId = await terminalApi.startPythonKernel({
      pythonPath,
      sessionId: 'step-through-tracer',
    });
    cachedStepThroughKernel = { kernelId, pythonPath };
  }

  let evalRes;
  try {
    evalRes = await terminalApi.evalPythonKernel({
      kernelId: cachedStepThroughKernel.kernelId,
      code: script,
    });
  } catch {
    const kernelId = await terminalApi.startPythonKernel({
      pythonPath,
      sessionId: 'step-through-tracer',
    });
    cachedStepThroughKernel = { kernelId, pythonPath };
    evalRes = await terminalApi.evalPythonKernel({ kernelId, code: script });
  }

  if (!evalRes.ok && !evalRes.stdout.includes(PY_TRACE_START_MARKER)) {
    throw new Error(
      evalRes.error ||
        evalRes.stderr ||
        '本地 Python 内核执行失败，请检查 Python 环境配置',
    );
  }

  return parsePythonTraceOutput(evalRes.stdout, {
    source,
    harness,
    combinedSource,
    userLineCount,
    maxSteps,
    durationMs: Math.round(performance.now() - startedAt),
    stderr: evalRes.stderr,
    kernelError: evalRes.error ?? undefined,
  });
}

// Re-export type helpers for strict TS consumers
export type { HeapObject, StackFrame };

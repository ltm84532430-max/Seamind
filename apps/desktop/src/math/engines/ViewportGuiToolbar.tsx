import { ToolBank } from '../presentation/InstrumentStage';
import { frames } from '../../performance/scheduler/frame-scheduler';
import { useEffect, useRef, useState } from 'react';
import type { EvaluatedSceneObject } from '../scene-graph/math-scene-evaluator';
import { surfaceClipRange } from './surface-layer';
import type {
  MathCoordSpace,
  MathCoordinateView,
  MathTickUnit,
  MathViewportToolMode,
} from '../scene-graph/math-scene-types';

interface ViewportGuiToolbarProps {
  items: readonly EvaluatedSceneObject[];
  view: MathCoordinateView;
  is3d: boolean;
  toolMode: MathViewportToolMode;
  onChangeView: (next: MathCoordinateView) => void;
  onChangeToolMode: (mode: MathViewportToolMode) => void;
}

const SPACE_OPTIONS: ReadonlyArray<{ id: MathCoordSpace; label: string }> = [
  { id: 'cartesian-2d', label: '2D 笛卡尔' },
  { id: 'cartesian-3d', label: '3D 笛卡尔' },
  { id: 'polar', label: '极坐标' },
  { id: 'spherical', label: '球坐标' },
  { id: 'stereographic', label: '球极投影' },
];

const TICK_OPTIONS: ReadonlyArray<{ id: MathTickUnit; label: string }> = [
  { id: 'decimal', label: '10 进制' },
  { id: 'pi', label: 'π 弧度' },
  { id: 'log', label: '对数' },
];

export function ViewportGuiToolbar({
  items,
  view,
  is3d,
  toolMode,
  onChangeView,
  onChangeToolMode,
}: ViewportGuiToolbarProps) {
  const [bendPlaying, setBendPlaying] = useState(false);
  const bendDirRef = useRef<1 | -1>(1);
  const viewRef = useRef(view);
  viewRef.current = view;
  const clipRange = surfaceClipRange(items, view.clipPlane.axis);
  function changeClipPlane(axis: 'x' | 'y' | 'z', enabled: boolean) {
    const { min, max } = surfaceClipRange(items, axis);
    const previous = view.clipPlane.value;
    const value =
      enabled &&
      (axis !== view.clipPlane.axis || previous <= min || previous > max)
        ? (min + max) / 2
        : previous;
    onChangeView({
      ...view,
      clipPlane: { ...view.clipPlane, axis, enabled, value },
    });
  }

  const isBendable =
    view.space === 'polar' ||
    view.space === 'spherical' ||
    view.space === 'stereographic';

  useEffect(() => {
    if (!bendPlaying || !isBendable) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      const cur = viewRef.current;
      let nextBend = cur.bend + bendDirRef.current * dt * 0.48;
      if (nextBend >= 1) {
        nextBend = 1;
        bendDirRef.current = -1;
      } else if (nextBend <= 0) {
        nextBend = 0;
        bendDirRef.current = 1;
      }
      onChangeView({ ...cur, bend: Number(nextBend.toFixed(3)) });
      rafId = frames.request('math', tick);
    };
    rafId = frames.request('math', tick);
    return () => frames.cancel(rafId);
  }, [bendPlaying, isBendable, onChangeView]);

  const handleSpaceChange = (space: MathCoordSpace) => {
    setBendPlaying(false);
    const shouldBend =
      space === 'polar' || space === 'spherical' || space === 'stereographic';
    onChangeView({
      ...view,
      space,
      bend: shouldBend ? 1 : 0,
      tickUnit: space === 'polar' ? 'pi' : view.tickUnit,
    });
  };

  return (
    <>
      <ToolBank label="操作" kind="tool">
        {/* Tool Mode: Orbit / Direct Drag / Math Probe */}
        <div className="math-vp-group" role="group" aria-label="画布交互工具">
          <button
            type="button"
            className={`math-vp-btn${toolMode === 'orbit' ? ' is-active' : ''}`}
            aria-pressed={toolMode === 'orbit'}
            title="视角导航（旋转/平移/缩放）"
            onClick={() => onChangeToolMode('orbit')}
          >
            {is3d ? '旋转 / 平移' : '平移'}
          </button>
          <button
            type="button"
            className={`math-vp-btn${toolMode === 'drag' ? ' is-active' : ''}`}
            aria-pressed={toolMode === 'drag'}
            title="在画布直接拖动向量末端、基向量与控制点（Shift 吸附网格）"
            onClick={() => onChangeToolMode('drag')}
          >
            拖拽点
          </button>
          {!is3d && (
            <button
              type="button"
              className={`math-vp-btn${toolMode === 'probe' ? ' is-active' : ''}`}
              aria-pressed={toolMode === 'probe'}
              title="沿曲线悬停读出坐标、切线斜率，并自动磁吸零点/极值/交点"
              onClick={() => onChangeToolMode('probe')}
            >
              探针
            </button>
          )}
        </div>
      </ToolBank>
      <ToolBank label="坐标" kind="space">
        <select
          className="math-vp-select"
          aria-label="坐标系空间"
          value={view.space}
          onChange={(e) => handleSpaceChange(e.target.value as MathCoordSpace)}
        >
          {SPACE_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </select>

        {/* MathBox Continuous Bend Control */}
        {isBendable && (
          <div className="math-vp-bend-box">
            <button
              type="button"
              className={`math-vp-btn${bendPlaying ? ' is-active' : ''}`}
              title={bendPlaying ? '暂停弯曲动画' : '连续播放 0→1 空间弯曲形变'}
              onClick={() => setBendPlaying((v) => !v)}
            >
              {bendPlaying ? '❚❚' : '▶'}
            </button>
            <span className="math-vp-bend-label">
              弯曲 {view.bend.toFixed(2)}
            </span>
            <input
              type="range"
              aria-label="弯曲程度"
              className="math-vp-bend-slider"
              min={0}
              max={1}
              step={0.01}
              value={view.bend}
              onChange={(e) => {
                setBendPlaying(false);
                onChangeView({ ...view, bend: Number(e.target.value) });
              }}
            />
          </div>
        )}

        {/* Tick Unit (10 / π / Log) */}
        <select
          className="math-vp-select"
          aria-label="刻度制式"
          value={view.tickUnit}
          onChange={(e) =>
            onChangeView({ ...view, tickUnit: e.target.value as MathTickUnit })
          }
        >
          {TICK_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </select>
      </ToolBank>
      <ToolBank label="显示" kind="display">
        <div className="math-vp-group">
          <button
            type="button"
            className={`math-vp-btn${view.showGrid ? ' is-active' : ''}`}
            aria-pressed={view.showGrid}
            onClick={() => onChangeView({ ...view, showGrid: !view.showGrid })}
          >
            网格
          </button>
          <button
            type="button"
            className={`math-vp-btn${view.showAxes ? ' is-active' : ''}`}
            aria-pressed={view.showAxes}
            onClick={() => onChangeView({ ...view, showAxes: !view.showAxes })}
          >
            坐标轴
          </button>
          {is3d && (
            <button
              type="button"
              className={`math-vp-btn${view.clipPlane.enabled ? ' is-active' : ''}`}
              aria-pressed={view.clipPlane.enabled}
              title="开启/关闭三维剖切面"
              onClick={() =>
                changeClipPlane(view.clipPlane.axis, !view.clipPlane.enabled)
              }
            >
              剖切
            </button>
          )}
        </div>

        {/* Optional 3D Clipping Plane Slider */}
        {is3d && view.clipPlane.enabled && (
          <div className="math-vp-bend-box">
            <select
              className="math-vp-select is-compact"
              value={view.clipPlane.axis}
              aria-label="剖切轴"
              onChange={(e) =>
                changeClipPlane(e.target.value as 'x' | 'y' | 'z', true)
              }
            >
              <option value="x">X≤</option>
              <option value="y">Y≤</option>
              <option value="z">Z≤</option>
            </select>
            <input
              type="range"
              className="math-vp-bend-slider"
              min={clipRange.min}
              max={clipRange.max}
              step={(clipRange.max - clipRange.min) / 200}
              aria-label="剖切位置"
              value={view.clipPlane.value}
              onChange={(e) =>
                onChangeView({
                  ...view,
                  clipPlane: {
                    ...view.clipPlane,
                    value: Number(e.target.value),
                  },
                })
              }
            />
            <span className="math-vp-bend-label">
              {Number(view.clipPlane.value.toPrecision(5))}
            </span>
          </div>
        )}
      </ToolBank>
    </>
  );
}

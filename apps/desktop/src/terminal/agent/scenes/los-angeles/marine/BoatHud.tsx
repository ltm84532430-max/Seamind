import type { RefObject } from 'react';
import type { BoatTelemetry } from '../../core/contracts';
import './boat.css';
export const sailingKeys = new Set([
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'KeyE',
  'KeyR',
]);
export function BoatHud({
  hud,
  boat,
}: {
  hud: RefObject<HTMLDivElement | null>;
  boat: BoatTelemetry;
}) {
  const {
    knots,
    heading,
    distance,
    bearing,
    moored,
    canDock,
    impact,
    throttle,
  } = boat;
  const hint =
    impact > 0.05
      ? '船体碰撞'
      : moored
        ? '已系泊'
        : canDock
          ? '可停靠'
          : distance < 14 && throttle <= 0.1
            ? '减速 · 平行靠岸'
            : throttle < 0
              ? '倒航'
              : '航行中';
  return (
    <div
      className="ag-boat-hud"
      tabIndex={-1}
      ref={hud}
      role="group"
      aria-label="小艇驾驶"
    >
      <div className="ag-boat-instruments">
        <span className="ag-boat-state" data-alert={impact > 0.05}>
          {hint}
        </span>
        <span>
          <strong>{knots.toFixed(1)}</strong> 节
        </span>
        <span>
          航向 <b>{String(Math.round(heading) % 360).padStart(3, '0')}°</b>
        </span>
        <span>
          <svg
            width="17"
            height="17"
            viewBox="0 0 20 20"
            aria-hidden="true"
            style={{ transform: `rotate(${moored ? 0 : bearing}deg)` }}
          >
            <path d="M10 1 17 18 10 14 3 18Z" fill="currentColor" />
          </svg>
          泊位 <b>{Math.round(distance)} m</b>
        </span>
      </div>
      <div className="ag-boat-keys">
        {[
          ['W S', '进退'],
          ['A D', '转向'],
          ['空格', '制动'],
          ['E', moored ? '解缆' : '系泊'],
          ['R', '回港'],
          ['Esc', '退出'],
        ].map(([key, label]) => (
          <span key={key}>
            <kbd>{key}</kbd>
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

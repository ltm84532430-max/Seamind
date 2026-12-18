import { memo, type RefObject } from 'react';
import type { DroneTelemetry, FlightMap } from '../../core/contracts';
import './flight.css';
const path = (points: number[][]) =>
  points.map(([x, z], i) => (i ? 'L' : 'M') + x + ' ' + z).join('');
const Chart = memo(function Chart({ map }: { map: FlightMap }) {
  return (
    <>
      <rect x={-3500} y={-3500} width={7000} height={7000} fill="#122c3d" />
      <rect x={-3500} y={-3500} width={7000} height={1760} fill="#3c554e" />
      <path d={path(map.coast) + 'Z'} fill="#384b57" />
      <path d={map.landmarks.map(path).join('')} fill="#687880" />
      <path
        d={map.roads.map(path).join('')}
        stroke="#607880"
        strokeWidth={8}
        fill="none"
      />
      <path
        d={map.roads.slice(0, map.routeCount).map(path).join('')}
        stroke="#b3c9ca"
        strokeWidth={16}
        fill="none"
      />
      <path d={path(map.bridge)} stroke="#efbf83" strokeWidth={24} />
      <circle
        cx={map.home[0]}
        cy={map.home[1]}
        r={37}
        stroke="#fff"
        strokeWidth={12}
        fill="none"
      />
    </>
  );
});
export function DroneHud({
  hud,
  data,
  map,
  hidden,
  locked,
}: {
  hud: RefObject<HTMLDivElement | null>;
  data: DroneTelemetry;
  map: FlightMap;
  hidden: boolean;
  locked: boolean;
}) {
  const { x, z, heading, speed, alert, altitude, distance, fov, district } =
    data;
  const bearing = Math.round(heading) % 360;
  const direction = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'][
    Math.round(heading / 45) % 8
  ];
  return (
    <div
      ref={hud}
      className="ag-flight"
      tabIndex={-1}
      role="group"
      aria-label="无人机飞行"
    >
      {!hidden && (
        <>
          <div className="ag-flight-mode">
            <i />
            {district} <small>FPV</small>
          </div>
          <div className="ag-flight-mark">
            <svg viewBox="0 0 52 24">
              <path
                d="M0 8h13l6 6m14 0 6-6h13M26 4v5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <circle cx="26" cy="12" r="1.5" fill="currentColor" />
            </svg>
          </div>
          <div className="ag-flight-rose">
            <b>{String(bearing).padStart(3, '0')}°</b> {direction}
          </div>
          <div className="ag-flight-stats">
            <span>
              离地 <b>{altitude.toFixed(1)}</b> m
            </span>
            <span>
              速度 <b>{speed.toFixed(1)}</b> m/s
            </span>
            <span>
              起点 <b>{Math.round(distance)}</b> m
            </span>
            <span>
              视场 <b>{Math.round(fov)}°</b>
            </span>
          </div>
          <div className="ag-flight-map">
            <svg
              viewBox={`${x - 790} ${z - 790} 1580 1580`}
              aria-label="北向航图"
            >
              <Chart map={map} />
              <g transform={`translate(${x} ${z}) rotate(${heading})`}>
                <path
                  d="M0 0 -242 -346 A420 420 0 0 1 242 -346 Z"
                  fill="#7af9d6"
                  opacity=".19"
                />
                <path
                  d="M0 -105 75 76 0 44 -75 76Z"
                  fill="#77ffda"
                  stroke="#082930"
                  strokeWidth="13"
                />
              </g>
            </svg>
            <b>N</b>
          </div>
          <div className="ag-flight-guide">
            {locked ? '鼠标转向' : '点击锁定视角 · 拖动环顾'} · WASD 移动 · Q 降
            · E 升 · Shift 加速 · Ctrl 慢飞 · 空格 悬停 · R 回位 · H 仪表 · Esc
            退出
          </div>
          {alert && <div className="ag-flight-alert">{alert}</div>}
        </>
      )}
    </div>
  );
}

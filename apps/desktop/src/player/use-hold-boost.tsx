import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import './hold-boost.css';

const HOLD_DELAY_MS = 220;
const RIGHT_ZONE_START_RATIO = 0.6;
const BOTTOM_CONTROLS_GUARD_PX = 58;
const MOVE_CANCEL_PX = 14;
const BOOST_RATE = 2;

export function useHoldBoost(
  getVideo: () => HTMLVideoElement | null,
  enabled: boolean,
) {
  const [boosting, setBoosting] = useState(false);
  const [activeRate, setActiveRate] = useState(BOOST_RATE);

  const getVideoRef = useRef(getVideo);
  getVideoRef.current = getVideo;

  const timerRef = useRef<number | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const startPointRef = useRef<{ x: number; y: number } | null>(null);
  const boostingRef = useRef(false);
  const savedRateRef = useRef(1);
  const startedFromPausedRef = useRef(false);
  const suppressClickRef = useRef(false);
  const suppressClickResetRef = useRef<number | null>(null);

  const clearPendingTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startPointRef.current = null;
  }, []);

  const stopBoost = useCallback(() => {
    clearPendingTimer();
    pointerIdRef.current = null;

    if (!boostingRef.current) return;
    boostingRef.current = false;
    setBoosting(false);

    const video = getVideoRef.current();
    if (video) {
      video.playbackRate = savedRateRef.current;
      if (startedFromPausedRef.current) {
        video.pause();
      }
    }
    startedFromPausedRef.current = false;

    // Suppress the synthetic trailing click fired by the browser right after pointerup
    // so releasing a long-press never toggles play/pause on the native <video>.
    suppressClickRef.current = true;
    if (suppressClickResetRef.current !== null) {
      window.clearTimeout(suppressClickResetRef.current);
    }
    suppressClickResetRef.current = window.setTimeout(() => {
      suppressClickRef.current = false;
      suppressClickResetRef.current = null;
    }, 180);
  }, [clearPendingTimer]);

  useEffect(() => {
    if (!enabled) {
      stopBoost();
    }
  }, [enabled, stopBoost]);

  useEffect(() => {
    const onGlobalRelease = () => {
      if (timerRef.current !== null || boostingRef.current) {
        stopBoost();
      }
    };
    window.addEventListener('pointerup', onGlobalRelease);
    window.addEventListener('pointercancel', onGlobalRelease);
    window.addEventListener('blur', onGlobalRelease);
    return () => {
      window.removeEventListener('pointerup', onGlobalRelease);
      window.removeEventListener('pointercancel', onGlobalRelease);
      window.removeEventListener('blur', onGlobalRelease);
      if (suppressClickResetRef.current !== null) {
        window.clearTimeout(suppressClickResetRef.current);
      }
      stopBoost();
    };
  }, [stopBoost]);

  const onPointerDownCapture = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled || event.button !== 0) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('button, a, input, select, textarea, [role="button"]')
      ) {
        return;
      }

      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const inRightZone =
        event.clientX >= rect.left + rect.width * RIGHT_ZONE_START_RATIO;
      const aboveBottomControls =
        event.clientY <= rect.bottom - BOTTOM_CONTROLS_GUARD_PX;
      if (!inRightZone || !aboveBottomControls) return;

      const video = getVideoRef.current();
      if (!video || video.readyState < 1) return;

      clearPendingTimer();
      pointerIdRef.current = event.pointerId;
      startPointRef.current = { x: event.clientX, y: event.clientY };

      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        const currentVideo = getVideoRef.current();
        if (!currentVideo) return;

        const prevRate = currentVideo.playbackRate || 1;
        savedRateRef.current = prevRate;
        const targetRate = Math.max(BOOST_RATE, prevRate);
        startedFromPausedRef.current = currentVideo.paused;
        if (currentVideo.paused) {
          void currentVideo.play().catch(() => undefined);
        }
        currentVideo.playbackRate = targetRate;
        boostingRef.current = true;
        suppressClickRef.current = true;
        setActiveRate(targetRate);
        setBoosting(true);
      }, HOLD_DELAY_MS);
    },
    [enabled, clearPendingTimer],
  );

  const onPointerMoveCapture = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (
        timerRef.current === null ||
        pointerIdRef.current !== event.pointerId ||
        !startPointRef.current
      ) {
        return;
      }
      const dx = event.clientX - startPointRef.current.x;
      const dy = event.clientY - startPointRef.current.y;
      if (dx * dx + dy * dy > MOVE_CANCEL_PX * MOVE_CANCEL_PX) {
        clearPendingTimer();
      }
    },
    [clearPendingTimer],
  );

  const onClickCapture = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    if (suppressClickResetRef.current !== null) {
      window.clearTimeout(suppressClickResetRef.current);
      suppressClickResetRef.current = null;
    }
    event.preventDefault();
    event.stopPropagation();
  }, []);

  return {
    boosting,
    activeRate,
    bind: {
      onPointerDownCapture,
      onPointerMoveCapture,
      onClickCapture,
    },
  };
}

export function HoldBoostOverlay({
  active,
  rate = BOOST_RATE,
}: {
  active: boolean;
  rate?: number;
}) {
  return (
    <div
      className={`player-hold-boost-overlay${active ? ' is-active' : ''}`}
      aria-hidden={!active}
    >
      <div className="player-hold-boost-glow" />
      <div className="player-hold-boost-pill" role="status">
        <span className="player-hold-boost-arrows" aria-hidden="true">
          <i className="player-hold-boost-arrow is-first" />
          <i className="player-hold-boost-arrow is-second" />
        </span>
        <span className="player-hold-boost-label">
          {rate.toFixed(1).replace(/\.0$/, '')}× 倍速播放
        </span>
      </div>
    </div>
  );
}

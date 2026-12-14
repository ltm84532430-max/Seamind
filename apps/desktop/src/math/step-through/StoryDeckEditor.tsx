import { useMemo, useState } from 'react';
import katex from 'katex';
import { ScrubNumber } from '../presentation/ScrubNumber';
import type { SceneCameraPose } from '../engines/MathSceneGraphViewport';
import type {
  MathStoryDeck,
  MathStoryEase,
  MathStorySlide,
  MathStoryTrack,
} from './story-deck-types';

interface StoryDeckEditorProps {
  deck: MathStoryDeck;
  currentSlideIndex: number;
  onChangeDeck: (next: MathStoryDeck) => void;
  onSelectSlide: (index: number) => void;
  onCaptureCamera?: () => SceneCameraPose | null;
}

function renderKatexSafe(tex: string): string {
  try {
    return katex.renderToString(tex, {
      displayMode: true,
      throwOnError: false,
      strict: false,
    });
  } catch {
    return tex;
  }
}

export function StoryDeckEditor({
  deck,
  currentSlideIndex,
  onChangeDeck,
  onSelectSlide,
  onCaptureCamera,
}: StoryDeckEditorProps) {
  const [editDrawerOpen, setEditDrawerOpen] = useState(false);

  const safeIdx = Math.max(
    0,
    Math.min(Math.max(0, deck.slides.length - 1), currentSlideIndex),
  );
  const activeSlide = deck.slides[safeIdx];

  const availableTrackTargets = useMemo(() => {
    const list: Array<{
      target: string;
      label: string;
      defFrom: number;
      defTo: number;
    }> = [];
    for (const p of deck.params) {
      list.push({
        target: `param:${p.name}`,
        label: `参数 ${p.name}`,
        defFrom: p.min,
        defTo: p.max,
      });
    }
    if (
      deck.view.space === 'polar' ||
      deck.view.space === 'spherical' ||
      deck.view.space === 'stereographic'
    ) {
      list.push({
        target: 'view:bend',
        label: '空间弯曲 Bend',
        defFrom: 0,
        defTo: 1,
      });
    }
    for (const obj of deck.objects) {
      list.push({
        target: `object:${obj.id}:reveal`,
        label: `${obj.label} · 路径生长`,
        defFrom: 0.02,
        defTo: 1,
      });
      list.push({
        target: `object:${obj.id}:opacity`,
        label: `${obj.label} · 透明度`,
        defFrom: 0.1,
        defTo: 1,
      });
      if (obj.kind === 'matrix-transform') {
        list.push({
          target: `object:${obj.id}:matrixT`,
          label: `${obj.label} · 矩阵形变 t`,
          defFrom: 0,
          defTo: 1,
        });
      }
    }
    return list;
  }, [deck.objects, deck.params, deck.view.space]);

  const patchSlide = (patch: Partial<MathStorySlide>) => {
    if (!activeSlide) return;
    const slides = deck.slides.map((s, idx) =>
      idx === safeIdx ? { ...s, ...patch } : s,
    );
    onChangeDeck({ ...deck, slides });
  };

  const handleAddSlide = () => {
    const prev = activeSlide;
    const newSlide: MathStorySlide = {
      id: `sl-${Date.now().toString(36)}`,
      phaseLabel: `阶段 ${deck.slides.length + 1}`,
      title: `Step ${deck.slides.length + 1} · 新推演步骤`,
      narration: '在此补充本步的几何直觉与代数推导说明。',
      formulaLatex: prev?.formulaLatex ?? '',
      changedTokens: ['新增步骤'],
      visibleObjectIds: prev
        ? [...prev.visibleObjectIds]
        : deck.objects.map((o) => o.id),
      tracks: [],
    };
    const nextSlides = [...deck.slides];
    nextSlides.splice(safeIdx + 1, 0, newSlide);
    onChangeDeck({
      ...deck,
      slides: nextSlides,
      currentSlideIndex: safeIdx + 1,
    });
    onSelectSlide(safeIdx + 1);
    setEditDrawerOpen(true);
  };

  const handleMoveSlide = (delta: -1 | 1) => {
    const targetIdx = safeIdx + delta;
    if (targetIdx < 0 || targetIdx >= deck.slides.length) return;
    const nextSlides = [...deck.slides];
    const [moved] = nextSlides.splice(safeIdx, 1);
    nextSlides.splice(targetIdx, 0, moved!);
    onChangeDeck({ ...deck, slides: nextSlides, currentSlideIndex: targetIdx });
    onSelectSlide(targetIdx);
  };

  const handleDeleteSlide = () => {
    if (deck.slides.length <= 1) return;
    const nextSlides = deck.slides.filter((_, idx) => idx !== safeIdx);
    const nextIdx = Math.max(0, safeIdx - 1);
    onChangeDeck({ ...deck, slides: nextSlides, currentSlideIndex: nextIdx });
    onSelectSlide(nextIdx);
  };

  const handleToggleObjectVisibility = (objId: string) => {
    if (!activeSlide) return;
    const exists = activeSlide.visibleObjectIds.includes(objId);
    const nextIds = exists
      ? activeSlide.visibleObjectIds.filter((id) => id !== objId)
      : [...activeSlide.visibleObjectIds, objId];
    patchSlide({ visibleObjectIds: nextIds });
  };

  const handleAddTrack = () => {
    if (!activeSlide) return;
    const fallback = availableTrackTargets[0];
    if (!fallback) return;
    const newTrack: MathStoryTrack = {
      target: fallback.target,
      label: fallback.label,
      from: fallback.defFrom,
      to: fallback.defTo,
      ease: 'cubicInOut',
    };
    patchSlide({ tracks: [...activeSlide.tracks, newTrack] });
  };

  const handlePatchTrack = (idx: number, partial: Partial<MathStoryTrack>) => {
    if (!activeSlide) return;
    const tracks = activeSlide.tracks.map((tr, i) =>
      i === idx ? { ...tr, ...partial } : tr,
    );
    patchSlide({ tracks });
  };

  const handleRemoveTrack = (idx: number) => {
    if (!activeSlide) return;
    patchSlide({ tracks: activeSlide.tracks.filter((_, i) => i !== idx) });
  };

  const handleRecordCamera = () => {
    const pose = onCaptureCamera?.();
    if (!pose) return;
    patchSlide({ camera: pose });
  };

  return (
    <div className="math-story-director">
      {/* 1. Slide Strip with Full CRUD & Reorder */}
      <div className="math-story-slides-strip">
        <div className="math-story-slides-list">
          {deck.slides.map((sl, idx) => (
            <button
              key={sl.id}
              type="button"
              className={`math-story-slide-pill${idx === safeIdx ? ' is-active' : ''}`}
              onClick={() => onSelectSlide(idx)}
            >
              <span className="math-story-slide-num">{idx + 1}</span>
              <span className="math-story-slide-tag">{sl.phaseLabel}</span>
            </button>
          ))}
        </div>
        <div className="math-story-slide-ops">
          <button
            type="button"
            className="math-obj-mini-chip"
            title="在当前步后新增推演步骤"
            onClick={handleAddSlide}
          >
            + 步骤
          </button>
          <button
            type="button"
            className="math-obj-icon-btn"
            disabled={safeIdx <= 0}
            title="步骤前移"
            onClick={() => handleMoveSlide(-1)}
          >
            ←
          </button>
          <button
            type="button"
            className="math-obj-icon-btn"
            disabled={safeIdx >= deck.slides.length - 1}
            title="步骤后移"
            onClick={() => handleMoveSlide(1)}
          >
            →
          </button>
          <button
            type="button"
            className="math-obj-icon-btn is-danger"
            disabled={deck.slides.length <= 1}
            title="删除当前步骤"
            onClick={handleDeleteSlide}
          >
            ×
          </button>
        </div>
      </div>

      {/* 3. Active Slide Narration + Formula Diff Highlight Card */}
      {activeSlide && (
        <div className="math-proc-hero-card">
          <div className="math-proc-hero-top">
            <span className="math-proc-phase-pill">
              {activeSlide.phaseLabel}
            </span>
            <div className="math-story-diff-tokens">
              {(activeSlide.changedTokens ?? []).map((tok) => (
                <span key={tok} className="math-proc-diff-badge">
                  {tok}
                </span>
              ))}
            </div>
            <button
              type="button"
              className={`math-obj-mini-chip${editDrawerOpen ? ' is-active' : ''}`}
              onClick={() => setEditDrawerOpen((v) => !v)}
            >
              {editDrawerOpen ? '收起编排' : '⚙ 编排本步'}
            </button>
          </div>
          <h4 className="math-proc-step-title">{activeSlide.title}</h4>
          <p className="math-proc-step-narration">{activeSlide.narration}</p>
          {activeSlide.formulaLatex && (
            <div
              className="math-proc-katex"
              dangerouslySetInnerHTML={{
                __html: renderKatexSafe(activeSlide.formulaLatex),
              }}
            />
          )}

          {/* Quick summary of active tracks & camera */}
          <div className="math-story-meta-footer">
            <span>
              显隐对象 {activeSlide.visibleObjectIds.length}/
              {deck.objects.length}
            </span>
            <span>动画轨 {activeSlide.tracks.length} 条</span>
            {activeSlide.camera && <span>📷 已绑定镜头</span>}
          </div>
        </div>
      )}

      {/* 4. Visual Slide Authoring & Track Director Drawer */}
      {activeSlide && editDrawerOpen && (
        <div className="math-story-edit-card">
          <div className="math-story-edit-row">
            <label>
              <span>步骤标题</span>
              <input
                type="text"
                value={activeSlide.title}
                onChange={(e) => patchSlide({ title: e.target.value })}
              />
            </label>
            <label>
              <span>阶段名</span>
              <input
                type="text"
                value={activeSlide.phaseLabel}
                onChange={(e) => patchSlide({ phaseLabel: e.target.value })}
              />
            </label>
          </div>

          <label className="math-story-edit-full">
            <span>数学公式 (LaTeX)</span>
            <input
              type="text"
              value={activeSlide.formulaLatex}
              onChange={(e) => patchSlide({ formulaLatex: e.target.value })}
            />
          </label>

          <label className="math-story-edit-full">
            <span>推演解说</span>
            <textarea
              rows={2}
              value={activeSlide.narration}
              onChange={(e) => patchSlide({ narration: e.target.value })}
            />
          </label>

          {/* Reveal Object Checkboxes */}
          <div className="math-story-section">
            <div className="math-story-section-head">
              <span>本步可见对象（Reveal）</span>
            </div>
            <div className="math-obj-toggle-row">
              {deck.objects.map((obj) => {
                const active = activeSlide.visibleObjectIds.includes(obj.id);
                return (
                  <button
                    key={obj.id}
                    type="button"
                    className={`math-obj-toggle-pill${active ? ' is-active' : ''}`}
                    onClick={() => handleToggleObjectVisibility(obj.id)}
                  >
                    <span
                      className="math-story-dot"
                      style={{ backgroundColor: obj.color }}
                    />
                    {obj.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Continuous Property Animation Tracks (MathBox Step/Track) */}
          <div className="math-story-section">
            <div className="math-story-section-head">
              <span>连续动画轨（随 τ: 0 → 1 平滑过渡）</span>
              <button
                type="button"
                className="math-obj-mini-chip"
                onClick={handleAddTrack}
              >
                + 添加轨道
              </button>
            </div>
            {activeSlide.tracks.length === 0 ? (
              <div className="math-story-empty-hint">
                点击「+ 添加轨道」可对任意参数、空间弯曲 Bend
                或曲线描边做平滑过渡。
              </div>
            ) : (
              <div className="math-story-track-list">
                {activeSlide.tracks.map((tr, idx) => (
                  <div
                    key={`${tr.target}-${idx}`}
                    className="math-story-track-row"
                  >
                    <select
                      className="math-vp-select is-compact"
                      value={tr.target}
                      onChange={(e) => {
                        const chosen = availableTrackTargets.find(
                          (x) => x.target === e.target.value,
                        );
                        handlePatchTrack(idx, {
                          target: e.target.value,
                          label: chosen?.label ?? e.target.value,
                          from: chosen?.defFrom ?? tr.from,
                          to: chosen?.defTo ?? tr.to,
                        });
                      }}
                    >
                      {availableTrackTargets.map((opt) => (
                        <option key={opt.target} value={opt.target}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <ScrubNumber
                      value={tr.from}
                      min={-50}
                      max={50}
                      step={0.05}
                      precision={2}
                      onChange={(v) => handlePatchTrack(idx, { from: v })}
                    />
                    <span className="math-story-arrow">→</span>
                    <ScrubNumber
                      value={tr.to}
                      min={-50}
                      max={50}
                      step={0.05}
                      precision={2}
                      onChange={(v) => handlePatchTrack(idx, { to: v })}
                    />
                    <select
                      className="math-vp-select is-compact"
                      value={tr.ease ?? 'cubicInOut'}
                      onChange={(e) =>
                        handlePatchTrack(idx, {
                          ease: e.target.value as MathStoryEase,
                        })
                      }
                    >
                      <option value="cubicInOut">缓入缓出</option>
                      <option value="quadOut">平滑减速</option>
                      <option value="linear">匀速</option>
                    </select>
                    <button
                      type="button"
                      className="math-obj-icon-btn is-danger"
                      onClick={() => handleRemoveTrack(idx)}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Camera Keyframe Binding */}
          <div className="math-story-section">
            <div className="math-story-section-head">
              <span>镜头关键帧</span>
              <div className="math-story-cam-ops">
                <button
                  type="button"
                  className="math-obj-mini-chip"
                  onClick={handleRecordCamera}
                >
                  📷 录制当前视角
                </button>
                {activeSlide.camera && (
                  <button
                    type="button"
                    className="math-obj-mini-chip"
                    onClick={() => patchSlide({ camera: undefined })}
                  >
                    清除镜头
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { downloadTextFile } from '../player/download';
import { shiftedDateByDays } from './calendar-model';
import { useConfirmDialog } from './ConfirmDialog';
import { formatFocusDuration } from './focus-heatmap-model';
import { activityApi, focusApi } from './task-api';
import { errorText } from './task-list-model';
import type {
  ActivityTrackerStatus,
  ActivityUsageSummary,
  FocusWhitelistItem,
} from './types';

interface Props {
  today: string;
}

const RANGE_OPTIONS: ReadonlyArray<{ days: 1 | 7 | 30; label: string }> = [
  { days: 1, label: '今日' },
  { days: 7, label: '近 7 天' },
  { days: 30, label: '近 30 天' },
];

export default function TaskScreenTimePanel({ today }: Props) {
  const { askConfirm, confirmDialog } = useConfirmDialog();
  const [rangeDays, setRangeDays] = useState<1 | 7 | 30>(1);
  const [summary, setSummary] = useState<ActivityUsageSummary | null>(null);
  const [status, setStatus] = useState<ActivityTrackerStatus | null>(null);
  const [whitelist, setWhitelist] = useState<FocusWhitelistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  const fromDate =
    rangeDays === 1 ? today : shiftedDateByDays(today, -(rangeDays - 1));

  const whitelistSet = useMemo(
    () => new Set(whitelist.map((item) => item.processName.toLowerCase())),
    [whitelist],
  );

  const reload = useCallback(async () => {
    try {
      const [nextSummary, nextStatus, nextWhitelist] = await Promise.all([
        activityApi.usageSummary(fromDate, today),
        activityApi.status(),
        focusApi.listWhitelist(),
      ]);
      setSummary(nextSummary);
      setStatus(nextStatus);
      setWhitelist(nextWhitelist);
      setError('');
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setLoading(false);
    }
  }, [fromDate, today]);

  useEffect(() => {
    void reload();
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        void reload();
      }
    }, 15_000);
    return () => window.clearInterval(id);
  }, [reload]);

  const toggleTracking = async () => {
    if (!status || savingSettings) return;
    setSavingSettings(true);
    try {
      const next = await activityApi.saveSettings({
        ...status.settings,
        trackingEnabled: !status.settings.trackingEnabled,
      });
      setStatus((cur) =>
        cur
          ? { ...cur, settings: next, isRunning: next.trackingEnabled }
          : null,
      );
      void reload();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setSavingSettings(false);
    }
  };

  const changeIdleThreshold = async (seconds: number) => {
    if (!status || savingSettings) return;
    setSavingSettings(true);
    try {
      const next = await activityApi.saveSettings({
        ...status.settings,
        idleThresholdSeconds: seconds,
      });
      setStatus((cur) => (cur ? { ...cur, settings: next } : null));
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setSavingSettings(false);
    }
  };

  const toggleBrowserUrls = async () => {
    if (!status || savingSettings) return;
    setSavingSettings(true);
    try {
      const next = await activityApi.saveSettings({
        ...status.settings,
        trackBrowserUrls: !status.settings.trackBrowserUrls,
      });
      setStatus((cur) => (cur ? { ...cur, settings: next } : null));
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setSavingSettings(false);
    }
  };

  const toggleWhitelistApp = async (processName: string, appName: string) => {
    const key = processName.toLowerCase();
    try {
      if (whitelistSet.has(key)) {
        await focusApi.deleteWhitelist(key);
        setWhitelist((cur) =>
          cur.filter((item) => item.processName.toLowerCase() !== key),
        );
      } else {
        const added = await focusApi.saveWhitelist(key, appName);
        setWhitelist((cur) => [
          added,
          ...cur.filter((item) => item.processName.toLowerCase() !== key),
        ]);
      }
    } catch (reason) {
      setError(errorText(reason));
    }
  };

  const handleClear = async () => {
    const ok = await askConfirm({
      title: '清空电脑使用时长记录？',
      message: '仅清空本地应用与网站使用时长数据，不会影响任务与专注热力图。',
      confirmLabel: '确认清空',
      danger: true,
    });
    if (!ok) return;
    try {
      await activityApi.clearUsage(null);
      await reload();
    } catch (reason) {
      setError(errorText(reason));
    }
  };

  const exportCsv = () => {
    if (!summary) return;
    const lines = [
      'type,name,detail,category_or_browser,duration_seconds,focus_seconds,count',
      ...summary.apps.map((app) =>
        [
          'app',
          `"${app.appName.replace(/"/g, '""')}"`,
          `"${app.processName.replace(/"/g, '""')}"`,
          `"${app.categoryLabel.replace(/"/g, '""')}"`,
          String(app.durationSeconds),
          String(app.focusDurationSeconds),
          String(app.switchCount),
        ].join(','),
      ),
      ...summary.websites.map((web) =>
        [
          'website',
          `"${web.domain.replace(/"/g, '""')}"`,
          `"${(web.siteTitle ?? '').replace(/"/g, '""')}"`,
          `"${web.browser.replace(/"/g, '""')}"`,
          String(web.durationSeconds),
          String(web.focusDurationSeconds),
          String(web.visitCount),
        ].join(','),
      ),
    ];
    downloadTextFile(
      `seamind-screen-time-${fromDate}-${today}.csv`,
      lines.join('\n'),
      'text/csv;charset=utf-8',
    );
  };

  const totalActive = summary?.totalActiveSeconds ?? 0;
  const totalFocus = summary?.totalFocusSeconds ?? 0;
  const focusRatio =
    totalActive > 0
      ? Math.min(100, Math.round((totalFocus / totalActive) * 100))
      : 0;
  const maxAppSec = Math.max(
    1,
    ...(summary?.apps.map((a) => a.durationSeconds) ?? [1]),
  );
  const maxWebSec = Math.max(
    1,
    ...(summary?.websites.map((w) => w.durationSeconds) ?? [1]),
  );
  const maxHourSec = Math.max(
    60,
    ...(summary?.hourly.map((h) => h.activeSeconds) ?? [60]),
  );

  return (
    <section className="t-screentime-panel" aria-label="电脑使用时长统计">
      <div className="t-planner-toolbar">
        <div className="t-planner-nav">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.days}
              type="button"
              className={rangeDays === opt.days ? 't-btn-primary' : 't-btn'}
              onClick={() => setRangeDays(opt.days)}
            >
              {opt.label}
            </button>
          ))}
          <span className="t-planner-range">
            {fromDate === today ? today : `${fromDate} 至 ${today}`}
          </span>
        </div>

        <div className="t-screentime-controls">
          <button
            type="button"
            className={
              status?.settings.trackingEnabled ? 't-btn-primary' : 't-btn'
            }
            disabled={savingSettings || !status}
            onClick={() => void toggleTracking()}
          >
            {status?.settings.trackingEnabled ? '● 本地采集中' : '○ 采集已暂停'}
          </button>

          {status && (
            <select
              className="t-field t-screentime-select"
              aria-label="空闲自动暂停阈值"
              value={status.settings.idleThresholdSeconds}
              disabled={savingSettings}
              onChange={(event) =>
                void changeIdleThreshold(Number(event.target.value))
              }
            >
              <option value={60}>1 分钟无操作暂停</option>
              <option value={180}>3 分钟无操作暂停</option>
              <option value={300}>5 分钟无操作暂停</option>
              <option value={600}>10 分钟无操作暂停</option>
            </select>
          )}

          {status && (
            <button
              type="button"
              className="t-btn"
              disabled={savingSettings}
              title="通过 Windows UI Automation 读取浏览器地址栏域名（零管理员权限）"
              onClick={() => void toggleBrowserUrls()}
            >
              {status.settings.trackBrowserUrls
                ? '网站识别：开'
                : '网站识别：关'}
            </button>
          )}

          <button type="button" className="t-btn" onClick={() => void reload()}>
            刷新
          </button>
          <button
            type="button"
            className="t-btn"
            disabled={!summary || totalActive === 0}
            onClick={exportCsv}
          >
            导出 CSV
          </button>
          <button
            type="button"
            className="t-btn-ghost"
            onClick={() => void handleClear()}
          >
            清空
          </button>
        </div>
      </div>

      <div className="t-screentime-privacy">
        <span>
          参考 ActivityWatch / Tai 本地采集架构 · 零管理员权限 · 每{' '}
          {status?.sampleIntervalSeconds ?? 2} 秒采样前台应用与浏览器站点 · 100%
          本地 SQLite 存储
        </span>
        {status?.currentApp && (
          <span className="t-screentime-live-chip">
            {status.isIdle
              ? '当前状态：空闲已暂停 (AFK)'
              : `当前前台：${status.currentApp}${status.currentDomain ? ` · ${status.currentDomain}` : ''}`}
          </span>
        )}
      </div>

      {error && (
        <p className="t-notice is-error" role="alert">
          <span>读取电脑使用时长失败：{error}</span>
          <button
            type="button"
            className="t-btn-ghost"
            onClick={() => void reload()}
          >
            重试
          </button>
        </p>
      )}

      <dl className="task-archive-metrics" aria-label="电脑使用时长概览">
        <div>
          <dt>活跃使用时长</dt>
          <dd>
            {formatFocusDuration(totalActive)} <span>已排除空闲</span>
          </dd>
        </div>
        <div>
          <dt>专注时段占比</dt>
          <dd>
            {focusRatio}% <span>专注 {formatFocusDuration(totalFocus)}</span>
          </dd>
        </div>
        <div>
          <dt>使用应用数</dt>
          <dd>
            {summary?.totalAppCount ?? 0} <span>个应用</span>
          </dd>
        </div>
        <div>
          <dt>访问网站数</dt>
          <dd>
            {summary?.totalSiteCount ?? 0} <span>个站点</span>
          </dd>
        </div>
      </dl>

      {loading && !summary ? (
        <p className="t-panel-empty">正在读取本地电脑使用时长数据…</p>
      ) : (
        <>
          <article className="t-worklog-card">
            <div className="t-screentime-card-head">
              <h3>24 小时活跃节律（总活跃 / 专注）</h3>
              <span className="t-screentime-legend">
                <i className="t-screentime-dot is-active" aria-hidden="true" />
                总活跃
                <i className="t-screentime-dot is-focus" aria-hidden="true" />
                专注时段
              </span>
            </div>
            <div
              className="t-screentime-hourly"
              role="img"
              aria-label="24小时活跃分布图"
            >
              {(summary?.hourly ?? []).map((slot) => {
                const activePct =
                  slot.activeSeconds > 0
                    ? Math.max(
                        4,
                        Math.round((slot.activeSeconds / maxHourSec) * 100),
                      )
                    : 0;
                const focusPct =
                  slot.focusSeconds > 0
                    ? Math.max(
                        4,
                        Math.round((slot.focusSeconds / maxHourSec) * 100),
                      )
                    : 0;
                return (
                  <div
                    key={slot.hour}
                    className="t-screentime-hour-col"
                    title={`${String(slot.hour).padStart(2, '0')}:00 · 活跃 ${formatFocusDuration(slot.activeSeconds)} · 专注 ${formatFocusDuration(slot.focusSeconds)}`}
                  >
                    <div className="t-screentime-hour-track">
                      {activePct > 0 && (
                        <div
                          className="t-screentime-hour-active"
                          style={{ height: `${activePct}%` }}
                        />
                      )}
                      {focusPct > 0 && (
                        <div
                          className="t-screentime-hour-focus"
                          style={{ height: `${focusPct}%` }}
                        />
                      )}
                    </div>
                    <span className="t-screentime-hour-label">
                      {slot.hour % 3 === 0 ? `${slot.hour}h` : ''}
                    </span>
                  </div>
                );
              })}
            </div>
          </article>

          {summary && summary.categories.length > 0 && (
            <article className="t-worklog-card">
              <h3>应用分类分布</h3>
              <div className="t-screentime-cats">
                {summary.categories.map((cat) => {
                  const pct =
                    totalActive > 0
                      ? Math.round((cat.durationSeconds / totalActive) * 100)
                      : 0;
                  return (
                    <div key={cat.category} className="t-screentime-cat-chip">
                      <span>{cat.label}</span>
                      <strong>
                        {formatFocusDuration(cat.durationSeconds)}
                      </strong>
                      <span className="t-screentime-cat-pct">{pct}%</span>
                    </div>
                  );
                })}
              </div>
            </article>
          )}

          <div className="t-worklog-grid">
            <article className="t-worklog-card">
              <div className="t-screentime-card-head">
                <h3>应用使用排行 ({summary?.apps.length ?? 0})</h3>
                <span className="t-screentime-hint">
                  可一键加入「方案B 专注白名单」
                </span>
              </div>
              {summary?.apps.length ? (
                <div className="t-screentime-list">
                  {summary.apps.slice(0, 20).map((app) => {
                    const widthPct = Math.max(
                      4,
                      Math.round((app.durationSeconds / maxAppSec) * 100),
                    );
                    const isOwn =
                      app.processName === 'markmap-desktop.exe' ||
                      app.processName === 'seamind.exe';
                    const isAllowed = whitelistSet.has(
                      app.processName.toLowerCase(),
                    );
                    return (
                      <div key={app.processName} className="t-screentime-row">
                        <div className="t-screentime-row-top">
                          <div className="t-screentime-row-name">
                            <strong>{app.appName}</strong>
                            <span className="t-screentime-row-sub">
                              {app.categoryLabel} · {app.processName}
                            </span>
                          </div>
                          <div className="t-screentime-row-right">
                            <span className="t-worklog-bar-val">
                              {formatFocusDuration(app.durationSeconds)}
                            </span>
                            {!isOwn && (
                              <button
                                type="button"
                                className={`t-screentime-wl-btn${isAllowed ? ' is-allowed' : ''}`}
                                title={
                                  isAllowed
                                    ? '点击移出专注白名单'
                                    : '加入方案 B 专注白名单（强锁定时允许切到此应用）'
                                }
                                onClick={() =>
                                  void toggleWhitelistApp(
                                    app.processName,
                                    app.appName,
                                  )
                                }
                              >
                                {isAllowed ? '✓ 白名单' : '+ 白名单'}
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="t-worklog-bar-track">
                          <div
                            className="t-worklog-bar-fill"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                        {app.lastTitle && (
                          <div
                            className="t-screentime-row-title"
                            title={app.lastTitle}
                          >
                            最近窗口：{app.lastTitle}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="t-panel-empty">
                  暂无应用采样记录。保持 Seamind 运行数秒后会自动记录。
                </p>
              )}
            </article>

            <article className="t-worklog-card">
              <div className="t-screentime-card-head">
                <h3>网站访问排行 ({summary?.websites.length ?? 0})</h3>
                <span className="t-screentime-hint">
                  自动识别 Chrome / Edge / Firefox 等浏览器域名
                </span>
              </div>
              {summary?.websites.length ? (
                <div className="t-screentime-list">
                  {summary.websites.slice(0, 20).map((web) => {
                    const widthPct = Math.max(
                      4,
                      Math.round((web.durationSeconds / maxWebSec) * 100),
                    );
                    return (
                      <div key={web.domain} className="t-screentime-row">
                        <div className="t-screentime-row-top">
                          <div className="t-screentime-row-name">
                            <strong>{web.domain}</strong>
                            <span className="t-screentime-row-sub">
                              {web.browser} · 切换 {web.visitCount} 次
                            </span>
                          </div>
                          <span className="t-worklog-bar-val">
                            {formatFocusDuration(web.durationSeconds)}
                          </span>
                        </div>
                        <div className="t-worklog-bar-track">
                          <div
                            className="t-worklog-bar-fill is-web"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                        {web.siteTitle && (
                          <div
                            className="t-screentime-row-title"
                            title={web.siteTitle}
                          >
                            {web.siteTitle}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="t-panel-empty">
                  暂无浏览器站点记录。在浏览器中访问网页后会自动识别域名与时长。
                </p>
              )}
            </article>
          </div>
        </>
      )}

      {confirmDialog}
    </section>
  );
}

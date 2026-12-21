import { useCallback, useEffect, useRef, useState } from 'react';
import Avatar from './Avatar';
import type { BiliAccount, BiliQrGenerateResult } from './bilibili';
import { usePlayerHost } from './host';
import { errorText, playerApi } from './player-api';

interface BilibiliAuthCardProps {
  compact?: boolean;
  onAuthChanged?: (account: BiliAccount) => void;
}

export default function BilibiliAuthCard({
  compact = false,
  onAuthChanged,
}: BilibiliAuthCardProps) {
  const host = usePlayerHost();
  const [account, setAccount] = useState<BiliAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [qr, setQr] = useState<BiliQrGenerateResult | null>(null);
  const [qrStatus, setQrStatus] = useState('');
  const [syncMessage, setSyncMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const pollTimerRef = useRef<number | null>(null);
  const onAuthChangedRef = useRef(onAuthChanged);
  onAuthChangedRef.current = onAuthChanged;

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const status = await playerApi.bilibiliAuthStatus();
      setAccount(status);
    } catch (reason) {
      setError(errorText(reason, '无法检查 Bilibili 登录状态'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    return stopPolling;
  }, [refreshStatus, stopPolling]);

  const startQrLogin = async () => {
    stopPolling();
    setBusy(true);
    setError('');
    setQrStatus('正在生成二维码…');
    try {
      const generated = await playerApi.bilibiliAuthQrGenerate();
      setQr(generated);
      setQrStatus('请使用哔哩哔哩手机 App 扫码登录');
      pollTimerRef.current = window.setInterval(async () => {
        try {
          const res = await playerApi.bilibiliAuthQrPoll(generated.qrcodeKey);
          setQrStatus(res.message);
          if (res.status === 'confirmed') {
            stopPolling();
            setQr(null);
            const nextAccount =
              res.account ?? (await playerApi.bilibiliAuthStatus());
            setAccount(nextAccount);
            onAuthChangedRef.current?.(nextAccount);
          } else if (res.status === 'expired' || res.status === 'error') {
            stopPolling();
          }
        } catch (reason) {
          stopPolling();
          setError(errorText(reason, '轮询扫码状态失败'));
        }
      }, 2200);
    } catch (reason) {
      setError(errorText(reason, '无法生成二维码'));
      setQrStatus('');
    } finally {
      setBusy(false);
    }
  };

  const syncFollowings = async () => {
    setSyncing(true);
    setError('');
    setSyncMessage('');
    try {
      const res = await playerApi.bilibiliFollowings(200);
      if (res.channels.length === 0) {
        setSyncMessage('当前账号没有可导入的公开关注 UP主。');
        return;
      }
      const summary = await playerApi.importChannels(res.channels);
      await host.reloadOverview();
      const parts = [`新增订阅 ${summary.added} 位 B站 UP主`];
      if (summary.existing > 0) parts.push(`${summary.existing} 位已在订阅中`);
      if (res.truncated) parts.push(`共关注 ${res.total} 位，已同步前 200 位`);
      const text = `${parts.join('，')}。`;
      setSyncMessage(text);
      host.notify(text);
    } catch (reason) {
      setError(errorText(reason, '同步 Bilibili 关注列表失败'));
    } finally {
      setSyncing(false);
    }
  };

  const logout = async () => {
    stopPolling();
    setBusy(true);
    setError('');
    try {
      await playerApi.bilibiliAuthLogout();
      const empty: BiliAccount = {
        loggedIn: false,
        mid: null,
        uname: null,
        face: null,
        vipStatus: 0,
        vipLabel: null,
      };
      setAccount(empty);
      setQr(null);
      setQrStatus('');
      onAuthChangedRef.current?.(empty);
    } catch (reason) {
      setError(errorText(reason, '退出登录失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`bili-auth-card${compact ? ' is-compact' : ''}`}>
      <div className="bili-auth-header">
        <div className="bili-auth-user">
          {account?.loggedIn ? (
            <>
              <Avatar
                name={account.uname || 'B站'}
                url={account.face}
                size={compact ? 26 : 32}
              />
              <div className="bili-auth-meta">
                <strong>{account.uname || 'Bilibili 用户'}</strong>
                <span>
                  UID {account.mid}
                  {account.vipLabel ? ` · ${account.vipLabel}` : ''}
                </span>
              </div>
            </>
          ) : (
            <div className="bili-auth-meta">
              <strong>
                {loading ? '正在检查 Bilibili 登录态…' : '未登录（游客模式）'}
              </strong>
              <span>
                登录后可按本人账号权限解锁 1080P 高清流与官方 AI/CC 字幕
              </span>
            </div>
          )}
        </div>
        <div className="bili-auth-actions">
          {account?.loggedIn ? (
            <>
              <button
                type="button"
                className="player-button is-primary"
                disabled={busy || syncing}
                onClick={() => void syncFollowings()}
              >
                {syncing ? '正在同步关注…' : '同步 B站关注'}
              </button>
              <button
                type="button"
                className="player-button"
                disabled={busy || syncing}
                onClick={() => void logout()}
              >
                退出登录
              </button>
            </>
          ) : (
            <button
              type="button"
              className="player-button is-primary"
              disabled={busy}
              onClick={() => void startQrLogin()}
            >
              {qr ? '刷新二维码' : '扫码登录'}
            </button>
          )}
        </div>
      </div>

      {syncMessage && (
        <p className="player-dialog-result" role="status">
          {syncMessage}
        </p>
      )}

      {qr && (
        <div className="bili-qr-box">
          {qr.svgDataUrl ? (
            <img
              className="bili-qr-img"
              src={qr.svgDataUrl}
              alt="Bilibili 扫码登录二维码"
            />
          ) : (
            <div className="bili-qr-fallback">
              <p>请复制以下授权链接到手机端打开：</p>
              <code>{qr.url}</code>
            </div>
          )}
          <div className="bili-qr-info">
            <p className="bili-qr-status">{qrStatus}</p>
            <p className="bili-qr-note">
              凭据仅保存在本机应用数据目录的 bilibili_session.json，不会上传。
            </p>
            <button
              type="button"
              className="player-button"
              onClick={() => {
                stopPolling();
                setQr(null);
                setQrStatus('');
              }}
            >
              取消扫码
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="player-dialog-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

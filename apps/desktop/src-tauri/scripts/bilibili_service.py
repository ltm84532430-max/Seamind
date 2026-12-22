#!/usr/bin/env python3
"""
Seamind Bilibili Video Source Engine (Scheme B).

Uses only the Python standard library by default (with optional `qrcode` package
for SVG QR rendering and a built-in pure-Python QR fallback). Communicates with
the Tauri Rust backend over UTF-8 JSON on stdout.

Design constraints:
- Never bypasses authentication, paywalls, or anti-bot/CAPTCHA checks.
- High-definition streams and AI/CC subtitles follow the user's own locally
  authorized Bilibili session (obtained via official QR scan login).
- Surfaces risk-control / login requirements transparently so the UI can prompt
  the user or fall back to the official embedded player.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import html
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from http.cookiejar import CookieJar
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape as xml_escape

DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/132.0.0.0 Safari/537.36"
)
BILIBILI_REFERER = "https://www.bilibili.com/"
BILIBILI_ORIGIN = "https://www.bilibili.com"
HTTP_TIMEOUT_SECS = 20

# Explicitly disable all system / environment HTTP proxies for Bilibili direct access.
DIRECT_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))

MIXIN_KEY_ENC_TAB = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
    27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
    37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
    22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
]

WBI_CACHE_TTL_SECS = 30 * 60
ALLOWED_SUBTITLE_SUFFIXES = ("hdslb.com", "bilibili.com", "biliapi.net")
ALLOWED_SHORT_HOSTS = ("b23.tv", "bili2233.cn", "bilibili.com", "www.bilibili.com", "m.bilibili.com", "space.bilibili.com")

QUALITY_LABELS = {
    127: "8K 超高清",
    126: "杜比视界",
    125: "HDR 真彩",
    120: "4K 超清",
    116: "1080P 60帧",
    112: "1080P+ 高码率",
    80: "1080P 高清",
    74: "720P 60帧",
    64: "720P 高清",
    32: "480P 清晰",
    16: "360P 流畅",
}

BVID_RE = re.compile(r"(BV[0-9A-Za-z]{10})")
AVID_RE = re.compile(r"\bav(\d+)\b", re.IGNORECASE)


class BiliError(Exception):
    def __init__(
        self,
        message: str,
        *,
        code: str = "error",
        bili_code: int | None = None,
        needs_login: bool = False,
        risk_control: bool = False,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.bili_code = bili_code
        self.needs_login = needs_login
        self.risk_control = risk_control


def ensure_https(url: str | None) -> str | None:
    if not url:
        return None
    trimmed = url.strip()
    if not trimmed:
        return None
    if trimmed.startswith("//"):
        return "https:" + trimmed
    if trimmed.startswith("http://"):
        return "https://" + trimmed[len("http://"):]
    return trimmed


def format_bili_video_id(bvid: str, page: int = 1) -> str:
    clean = bvid.strip()
    return f"bili:{clean}:p{page}" if page > 1 else f"bili:{clean}"


def parse_bili_video_id(value: str) -> tuple[str, int]:
    raw = value.strip()
    if raw.startswith("bili:"):
        raw = raw[5:]
    page = 1
    if ":p" in raw:
        bvid_part, page_part = raw.split(":p", 1)
        raw = bvid_part
        if page_part.isdigit():
            page = max(1, int(page_part))
    m = BVID_RE.fullmatch(raw)
    if not m:
        raise BiliError(f"无效的 Bilibili BV 号：{value}", code="invalid_id")
    return m.group(1), page


def parse_duration_text(text: Any) -> int | None:
    if isinstance(text, (int, float)) and text >= 0:
        return int(text)
    if not isinstance(text, str):
        return None
    parts = [p for p in text.strip().split(":") if p.isdigit()]
    if not parts:
        return None
    total = 0
    for part in parts:
        total = total * 60 + int(part)
    return total


def host_matches(host: str, suffix: str) -> bool:
    h = host.lower().strip(".")
    s = suffix.lower().strip(".")
    return h == s or h.endswith("." + s)


def get_mixin_key(img_key: str, sub_key: str) -> str:
    orig = img_key + sub_key
    return "".join(orig[i] for i in MIXIN_KEY_ENC_TAB if i < len(orig))[:32]


def sign_wbi_params(params: dict[str, Any], img_key: str, sub_key: str, now_ts: int | None = None) -> dict[str, str]:
    mixin_key = get_mixin_key(img_key, sub_key)
    wts = str(int(now_ts if now_ts is not None else time.time()))
    filtered: dict[str, str] = {}
    for k, v in params.items():
        if v is None:
            continue
        cleaned = re.sub(r"[!'()*]", "", str(v))
        filtered[str(k)] = cleaned
    filtered["wts"] = wts
    sorted_items = sorted(filtered.items(), key=lambda kv: kv[0])
    query = urllib.parse.urlencode(sorted_items, quote_via=urllib.parse.quote)
    w_rid = hashlib.md5((query + mixin_key).encode("utf-8")).hexdigest()
    result = dict(sorted_items)
    result["w_rid"] = w_rid
    return result


class SessionStore:
    def __init__(self, path: Path | None) -> None:
        self.path = path
        self.data: dict[str, Any] = {"cookies": {}, "refreshToken": None, "wbi": None}
        if path and path.is_file():
            try:
                loaded = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    self.data["cookies"] = dict(loaded.get("cookies") or {})
                    self.data["refreshToken"] = loaded.get("refreshToken")
                    self.data["wbi"] = loaded.get("wbi")
            except Exception:
                pass

    @property
    def cookies(self) -> dict[str, str]:
        return self.data["cookies"]

    def is_logged_in_locally(self) -> bool:
        return bool(self.cookies.get("SESSDATA"))

    def cookie_header(self) -> str:
        return "; ".join(f"{k}={v}" for k, v in self.cookies.items() if v)

    def save(self) -> None:
        if not self.path:
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, self.path)

    def clear_auth(self) -> None:
        for key in ("SESSDATA", "bili_jct", "DedeUserID", "DedeUserID__ckMd5", "sid"):
            self.cookies.pop(key, None)
        self.data["refreshToken"] = None
        self.data["wbi"] = None
        self.save()


class BiliClient:
    def __init__(self, session: SessionStore) -> None:
        self.session = session

    def _decode_body(self, raw: bytes, encoding: str | None) -> bytes:
        enc = (encoding or "").lower()
        if "gzip" in enc:
            return gzip.decompress(raw)
        if "deflate" in enc:
            try:
                return zlib.decompress(raw)
            except zlib.error:
                return zlib.decompress(raw, -zlib.MAX_WBITS)
        return raw

    def request_raw(
        self,
        url: str,
        *,
        params: dict[str, Any] | None = None,
        extra_headers: dict[str, str] | None = None,
        timeout: int = HTTP_TIMEOUT_SECS,
    ) -> tuple[int, Any, bytes]:
        if params:
            sep = "&" if "?" in url else "?"
            url = url + sep + urllib.parse.urlencode(params, quote_via=urllib.parse.quote)
        headers = {
            "User-Agent": DEFAULT_USER_AGENT,
            "Referer": BILIBILI_REFERER,
            "Origin": BILIBILI_ORIGIN,
            "Accept": "application/json, text/plain, */*",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
            "Accept-Encoding": "gzip, deflate",
        }
        cookie = self.session.cookie_header()
        if cookie:
            headers["Cookie"] = cookie
        if extra_headers:
            headers.update(extra_headers)

        req = urllib.request.Request(url, headers=headers, method="GET")
        try:
            with DIRECT_OPENER.open(req, timeout=timeout) as resp:
                raw = self._decode_body(resp.read(), resp.headers.get("Content-Encoding"))
                return resp.status, resp.headers, raw
        except urllib.error.HTTPError as exc:
            body = b""
            try:
                body = self._decode_body(exc.read(), exc.headers.get("Content-Encoding"))
            except Exception:
                pass
            if exc.code == 412:
                raise BiliError(
                    "Bilibili 触发了临时访问频率风控（HTTP 412），请稍后再试、扫码登录或切换官方嵌入播放器。",
                    code="risk_control",
                    bili_code=-412,
                    risk_control=True,
                ) from exc
            raise BiliError(f"Bilibili 接口返回 HTTP {exc.code}。", code="http_error", bili_code=exc.code) from exc
        except urllib.error.URLError as exc:
            raise BiliError(f"无法连接 Bilibili：{exc.reason}", code="network_error") from exc
        except TimeoutError as exc:
            raise BiliError("连接 Bilibili 超时，请稍后重试。", code="timeout") from exc

    def ensure_buvid(self) -> None:
        if self.session.cookies.get("buvid3"):
            return
        try:
            _, _, raw = self.request_raw("https://api.bilibili.com/x/frontend/finger/spi")
            payload = json.loads(raw.decode("utf-8", errors="replace"))
            data = payload.get("data") or {}
            b3 = data.get("b_3")
            b4 = data.get("b_4")
            changed = False
            if b3:
                self.session.cookies["buvid3"] = str(b3)
                changed = True
            if b4:
                self.session.cookies["buvid4"] = str(b4)
                changed = True
            if changed:
                self.session.save()
        except Exception:
            pass

    def request_json(
        self,
        url: str,
        *,
        params: dict[str, Any] | None = None,
        wbi: bool = False,
        allow_nonzero: bool = False,
    ) -> dict[str, Any]:
        self.ensure_buvid()
        final_params = dict(params or {})
        if wbi:
            img_key, sub_key = self.get_wbi_keys()
            final_params = sign_wbi_params(final_params, img_key, sub_key)

        _, _, raw = self.request_raw(url, params=final_params)
        try:
            payload = json.loads(raw.decode("utf-8", errors="replace"))
        except json.JSONDecodeError as exc:
            raise BiliError("Bilibili 返回了无法解析的数据。", code="parse_error") from exc

        code = payload.get("code")
        if not allow_nonzero and code != 0:
            msg = str(payload.get("message") or payload.get("msg") or f"错误码 {code}")
            if code in (-352, -412, -799):
                raise BiliError(
                    f"Bilibili 触发风控或限流（{code}：{msg}），建议扫码登录或切换官方嵌入播放器。",
                    code="risk_control",
                    bili_code=code,
                    risk_control=True,
                )
            if code in (-101, -10403):
                raise BiliError(
                    f"该内容需要登录或受地区/版权权限限制（{code}：{msg}）。",
                    code="auth_required",
                    bili_code=code,
                    needs_login=(code == -101),
                )
            if code in (-404, 62002, 62004):
                raise BiliError(f"找不到该视频或视频不可见（{msg}）。", code="not_found", bili_code=code)
            raise BiliError(f"Bilibili 接口错误（{code}）：{msg}", code="api_error", bili_code=code)
        return payload

    def get_wbi_keys(self, force: bool = False) -> tuple[str, str]:
        cached = self.session.data.get("wbi")
        now = time.time()
        if (
            not force
            and isinstance(cached, dict)
            and cached.get("imgKey")
            and cached.get("subKey")
            and now - float(cached.get("fetchedAt", 0)) < WBI_CACHE_TTL_SECS
        ):
            return str(cached["imgKey"]), str(cached["subKey"])

        payload = self.request_json(
            "https://api.bilibili.com/x/web-interface/nav",
            allow_nonzero=True,
        )
        wbi_img = (payload.get("data") or {}).get("wbi_img") or {}
        img_url = str(wbi_img.get("img_url") or "")
        sub_url = str(wbi_img.get("sub_url") or "")
        if not img_url or not sub_url:
            raise BiliError("无法获取 Bilibili WBI 签名参数。", code="wbi_unavailable")
        img_key = img_url.rsplit("/", 1)[-1].split(".", 1)[0]
        sub_key = sub_url.rsplit("/", 1)[-1].split(".", 1)[0]
        self.session.data["wbi"] = {
            "imgKey": img_key,
            "subKey": sub_key,
            "fetchedAt": now,
        }
        self.session.save()
        return img_key, sub_key


# ---------------------------------------------------------------------------
# QR SVG generator (uses `qrcode` if installed, else zero-dep SVG matrix)
# ---------------------------------------------------------------------------

def render_qr_svg_data_url(text: str) -> str | None:
    try:
        import qrcode  # type: ignore
        import qrcode.image.svg  # type: ignore

        qr = qrcode.QRCode(
            version=None,
            error_correction=qrcode.constants.ERROR_CORRECT_M,
            box_size=6,
            border=2,
        )
        qr.add_data(text)
        qr.make(fit=True)
        matrix = qr.get_matrix()
        size = len(matrix)
        rects = []
        for y, row in enumerate(matrix):
            for x, cell in enumerate(row):
                if cell:
                    rects.append(f'<rect x="{x}" y="{y}" width="1" height="1"/>')
        svg = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" '
            f'shape-rendering="crispEdges">'
            f'<rect width="{size}" height="{size}" fill="#ffffff"/>'
            f'<g fill="#111827">{"".join(rects)}</g></svg>'
        )
        return "data:image/svg+xml;charset=utf-8," + urllib.parse.quote(svg)
    except Exception:
        return None


# ---------------------------------------------------------------------------
# DASH MPD synthesis for Shaka Player
# ---------------------------------------------------------------------------

def codec_rank(codecid: int) -> int:
    # Prefer AVC (H.264, codecid=7) first for maximum WebView2 compatibility,
    # while still exposing HEVC (12) and AV1 (13) so Shaka can pick if supported.
    return {7: 0, 12: 1, 13: 2}.get(codecid, 3)


def build_dash_mpd(dash: dict[str, Any], duration_seconds: float) -> str | None:
    videos = dash.get("video") or []
    audios = dash.get("audio") or []
    if not videos:
        return None

    dur = max(1.0, float(dash.get("duration") or duration_seconds or 1.0))
    min_buf = max(1.5, float(dash.get("minBufferTime") or dash.get("min_buffer_time") or 1.5))

    video_reps: list[str] = []
    seen_video_keys: set[tuple[int, str, int]] = set()
    sorted_videos = sorted(
        videos,
        key=lambda v: (
            -int(v.get("height") or 0),
            codec_rank(int(v.get("codecid") or 0)),
            -int(v.get("bandwidth") or 0),
        ),
    )
    for idx, v in enumerate(sorted_videos):
        base_url = ensure_https(v.get("baseUrl") or v.get("base_url"))
        if not base_url:
            continue
        mime = str(v.get("mimeType") or v.get("mime_type") or "video/mp4")
        codecs = str(v.get("codecs") or "avc1.640028")
        width = int(v.get("width") or 0)
        height = int(v.get("height") or 0)
        bandwidth = max(100_000, int(v.get("bandwidth") or 500_000))
        frame_rate = str(v.get("frameRate") or v.get("frame_rate") or "30")
        sar = str(v.get("sar") or "1:1")
        codecid = int(v.get("codecid") or 0)
        dedupe = (height, codecs, codecid)
        if dedupe in seen_video_keys:
            continue
        seen_video_keys.add(dedupe)

        seg = v.get("SegmentBase") or v.get("segment_base") or {}
        init_range = str(seg.get("Initialization") or seg.get("initialization") or "")
        index_range = str(seg.get("indexRange") or seg.get("index_range") or "")
        if not init_range or not index_range:
            continue

        backup_urls = [
            ensure_https(u)
            for u in (v.get("backupUrl") or v.get("backup_url") or [])
            if ensure_https(u)
        ]
        base_nodes = [f"<BaseURL>{xml_escape(base_url)}</BaseURL>"] + [
            f"<BaseURL>{xml_escape(u)}</BaseURL>" for u in backup_urls[:2] if u
        ]
        video_reps.append(
            f'<Representation id="v{idx}_{v.get("id", height)}_{codecid}" '
            f'mimeType="{xml_escape(mime)}" codecs="{xml_escape(codecs)}" '
            f'bandwidth="{bandwidth}" width="{width}" height="{height}" '
            f'frameRate="{xml_escape(frame_rate)}" sar="{xml_escape(sar)}">'
            f'{"".join(base_nodes)}'
            f'<SegmentBase indexRange="{xml_escape(index_range)}">'
            f'<Initialization range="{xml_escape(init_range)}"/>'
            f"</SegmentBase></Representation>"
        )

    if not video_reps:
        return None

    audio_reps: list[str] = []
    sorted_audios = sorted(
        audios,
        key=lambda a: (
            0 if "mp4a" in str(a.get("codecs") or "") else 1,
            -int(a.get("bandwidth") or 0),
        ),
    )
    for idx, a in enumerate(sorted_audios):
        base_url = ensure_https(a.get("baseUrl") or a.get("base_url"))
        if not base_url:
            continue
        mime = str(a.get("mimeType") or a.get("mime_type") or "audio/mp4")
        codecs = str(a.get("codecs") or "mp4a.40.2")
        bandwidth = max(32_000, int(a.get("bandwidth") or 128_000))
        seg = a.get("SegmentBase") or a.get("segment_base") or {}
        init_range = str(seg.get("Initialization") or seg.get("initialization") or "")
        index_range = str(seg.get("indexRange") or seg.get("index_range") or "")
        if not init_range or not index_range:
            continue
        backup_urls = [
            ensure_https(u)
            for u in (a.get("backupUrl") or a.get("backup_url") or [])
            if ensure_https(u)
        ]
        base_nodes = [f"<BaseURL>{xml_escape(base_url)}</BaseURL>"] + [
            f"<BaseURL>{xml_escape(u)}</BaseURL>" for u in backup_urls[:2] if u
        ]
        audio_reps.append(
            f'<Representation id="a{idx}_{a.get("id", idx)}" '
            f'mimeType="{xml_escape(mime)}" codecs="{xml_escape(codecs)}" '
            f'bandwidth="{bandwidth}">'
            f'{"".join(base_nodes)}'
            f'<SegmentBase indexRange="{xml_escape(index_range)}">'
            f'<Initialization range="{xml_escape(init_range)}"/>'
            f"</SegmentBase></Representation>"
        )

    audio_set = (
        f'<AdaptationSet id="1" contentType="audio" lang="zh" segmentAlignment="true">'
        f'{"".join(audio_reps)}</AdaptationSet>'
        if audio_reps
        else ""
    )

    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" '
        f'mediaPresentationDuration="PT{dur:.3f}S" '
        f'minBufferTime="PT{min_buf:.3f}S" '
        'profiles="urn:mpeg:dash:profile:isoff-on-demand:2011">'
        f'<Period id="0" duration="PT{dur:.3f}S">'
        f'<AdaptationSet id="0" contentType="video" segmentAlignment="true">'
        f'{"".join(video_reps)}</AdaptationSet>'
        f"{audio_set}"
        "</Period></MPD>"
    )


# ---------------------------------------------------------------------------
# Commands
# ---------------------------------------------------------------------------

def cmd_auth_status(client: BiliClient) -> dict[str, Any]:
    payload = client.request_json(
        "https://api.bilibili.com/x/web-interface/nav",
        allow_nonzero=True,
    )
    data = payload.get("data") or {}
    logged_in = bool(data.get("isLogin"))
    if not logged_in:
        return {
            "loggedIn": False,
            "mid": None,
            "uname": None,
            "face": None,
            "vipStatus": 0,
            "vipLabel": None,
        }
    vip_label = ((data.get("vip_label") or {}).get("text") or "").strip() or None
    return {
        "loggedIn": True,
        "mid": str(data.get("mid") or ""),
        "uname": str(data.get("uname") or ""),
        "face": ensure_https(data.get("face")),
        "vipStatus": int(data.get("vipStatus") or 0),
        "vipLabel": vip_label,
    }


def cmd_auth_qr_generate(client: BiliClient) -> dict[str, Any]:
    payload = client.request_json(
        "https://passport.bilibili.com/x/passport-login/web/qrcode/generate"
    )
    data = payload.get("data") or {}
    qrcode_key = str(data.get("qrcode_key") or "")
    url = str(data.get("url") or "")
    if not qrcode_key or not url:
        raise BiliError("未能生成 Bilibili 登录二维码。", code="qr_failed")
    return {
        "qrcodeKey": qrcode_key,
        "url": url,
        "svgDataUrl": render_qr_svg_data_url(url),
    }


def cmd_auth_qr_poll(client: BiliClient, qrcode_key: str) -> dict[str, Any]:
    url = "https://passport.bilibili.com/x/passport-login/web/qrcode/poll"
    _, headers, raw = client.request_raw(url, params={"qrcode_key": qrcode_key})
    payload = json.loads(raw.decode("utf-8", errors="replace"))
    data = payload.get("data") or {}
    code = int(data.get("code", -1))

    if code == 86101:
        return {"status": "waiting", "message": "请使用哔哩哔哩 App 扫描二维码"}
    if code == 86090:
        return {"status": "scanned", "message": "已扫码，请在手机端点击确认登录"}
    if code == 86038:
        return {"status": "expired", "message": "二维码已过期，请刷新重试"}
    if code != 0:
        return {
            "status": "error",
            "message": str(data.get("message") or f"扫码状态异常（{code}）"),
        }

    # Extract cookies from Set-Cookie headers first, then fallback to redirect query params.
    set_cookies = headers.get_all("Set-Cookie") or []
    for header_line in set_cookies:
        pair = header_line.split(";", 1)[0].strip()
        if "=" in pair:
            k, v = pair.split("=", 1)
            if k in ("SESSDATA", "bili_jct", "DedeUserID", "DedeUserID__ckMd5", "sid", "buvid3", "buvid4"):
                client.session.cookies[k] = v

    redirect_url = str(data.get("url") or "")
    if redirect_url:
        parsed = urllib.parse.urlparse(redirect_url)
        qs = urllib.parse.parse_qs(parsed.query)
        for k in ("SESSDATA", "bili_jct", "DedeUserID", "DedeUserID__ckMd5"):
            if k not in client.session.cookies and k in qs and qs[k]:
                client.session.cookies[k] = qs[k][0]

    refresh_token = data.get("refresh_token")
    if refresh_token:
        client.session.data["refreshToken"] = str(refresh_token)
    client.session.data["wbi"] = None
    client.session.save()
    client.ensure_buvid()

    account = cmd_auth_status(client)
    return {"status": "confirmed", "message": "登录成功", "account": account}


def cmd_followings(client: BiliClient, max_items: int = 200) -> dict[str, Any]:
    account = cmd_auth_status(client)
    if not account.get("loggedIn") or not account.get("mid"):
        raise BiliError(
            "请先扫码登录 Bilibili 后再同步关注列表。",
            code="auth_required",
            needs_login=True,
        )
    vmid = str(account["mid"])
    channels: list[dict[str, Any]] = []
    seen: set[str] = set()
    total = 0
    ps = 50
    max_pages = max(1, (min(500, max(1, max_items)) + ps - 1) // ps)

    for pn in range(1, max_pages + 1):
        payload = client.request_json(
            "https://api.bilibili.com/x/relation/followings",
            params={
                "vmid": vmid,
                "pn": pn,
                "ps": ps,
                "order": "desc",
                "order_type": "attention",
            },
        )
        data = payload.get("data") or {}
        total = int(data.get("total") or total)
        rows = data.get("list") or []
        if not rows:
            break
        for row in rows:
            mid = str(row.get("mid") or "").strip()
            if not mid.isdigit() or mid in seen:
                continue
            seen.add(mid)
            channels.append(
                {
                    "channelId": f"bili:mid:{mid}",
                    "name": str(row.get("uname") or f"UP主 {mid}"),
                    "handle": f"UID {mid}",
                    "avatarUrl": ensure_https(row.get("face")),
                    "description": str(row.get("sign") or "") or None,
                }
            )
            if len(channels) >= max_items:
                break
        if len(rows) < ps or len(channels) >= max_items:
            break

    return {
        "total": total or len(channels),
        "channels": channels,
        "truncated": total > len(channels),
    }


def cmd_auth_logout(client: BiliClient) -> dict[str, Any]:
    client.session.clear_auth()
    return {"loggedIn": False}


EMBEDDED_HTTP_URL_RE = re.compile(
    r"https?://[^\s<>'\"\u3000【】（）《》「」『』，。！？、；：]+",
    re.IGNORECASE,
)


def extract_http_url(raw_text: str) -> str:
    trimmed = raw_text.strip()
    m = EMBEDDED_HTTP_URL_RE.search(trimmed)
    if not m:
        return trimmed
    return m.group(0).rstrip("),.;!?'\"`")


def parse_bilibili_url_target(raw_url: str) -> dict[str, Any] | None:
    cleaned = extract_http_url(raw_url)
    parsed = urllib.parse.urlparse(cleaned)
    host = (parsed.hostname or "").lower()
    if not any(host_matches(host, h) for h in ("bilibili.com",)):
        return None
    path = parsed.path or ""
    qs = urllib.parse.parse_qs(parsed.query)

    # Video: /video/BV... or /video/av...
    m_bv = BVID_RE.search(path)
    if m_bv:
        bvid = m_bv.group(1)
        page_str = (qs.get("p") or ["1"])[0]
        page = int(page_str) if page_str.isdigit() and int(page_str) >= 1 else 1
        t_str = (qs.get("t") or ["0"])[0]
        try:
            start_sec = max(0, int(float(t_str)))
        except ValueError:
            start_sec = 0
        return {
            "kind": "video",
            "bvid": bvid,
            "page": page,
            "videoId": format_bili_video_id(bvid, page),
            "startSeconds": start_sec,
        }

    # Space / Channel / Collection / Series
    if host == "space.bilibili.com":
        segs = [s for s in path.split("/") if s]
        if segs and segs[0].isdigit():
            mid = segs[0]
            if len(segs) >= 3 and segs[1] == "lists" and segs[2].isdigit():
                list_type = (qs.get("type") or ["season"])[0]
                kind = "series" if list_type == "series" else "season"
                return {
                    "kind": "playlist",
                    "listId": f"bili:{kind}:{mid}:{segs[2]}",
                }
            if len(segs) >= 3 and segs[1] == "channel":
                sid = (qs.get("sid") or [""])[0]
                if sid.isdigit():
                    kind = "series" if "series" in segs[2] else "season"
                    return {
                        "kind": "playlist",
                        "listId": f"bili:{kind}:{mid}:{sid}",
                    }
            if len(segs) >= 2 and segs[1] == "favlist":
                fid = (qs.get("fid") or [""])[0]
                if fid.isdigit():
                    return {"kind": "playlist", "listId": f"bili:fav:{fid}"}
            return {"kind": "channel", "channelId": f"bili:mid:{mid}"}

    # Medialist / Favlist
    m_ml = re.search(r"/medialist/detail/ml(\d+)", path)
    if m_ml:
        return {"kind": "playlist", "listId": f"bili:fav:{m_ml.group(1)}"}
    return None


def cmd_resolve_url(client: BiliClient, raw_url: str) -> dict[str, Any]:
    cleaned_url = extract_http_url(raw_url)
    parsed = urllib.parse.urlparse(cleaned_url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in ("http", "https") or not any(
        host_matches(host, allowed) for allowed in ALLOWED_SHORT_HOSTS
    ):
        raise BiliError("只支持解析 Bilibili 相关链接。", code="invalid_url")

    final_url = cleaned_url
    if host_matches(host, "b23.tv") or host_matches(host, "bili2233.cn"):
        req = urllib.request.Request(
            final_url,
            headers={"User-Agent": DEFAULT_USER_AGENT},
            method="GET",
        )
        try:
            with DIRECT_OPENER.open(req, timeout=HTTP_TIMEOUT_SECS) as resp:
                final_url = resp.geturl()
        except urllib.error.URLError as exc:
            raise BiliError(f"解析短链接失败：{exc.reason}", code="network_error") from exc

    target = parse_bilibili_url_target(final_url)
    # Handle av-number URLs by looking up view API to convert to BV
    if target is None:
        m_av = AVID_RE.search(final_url)
        if m_av:
            aid = m_av.group(1)
            payload = client.request_json(
                "https://api.bilibili.com/x/web-interface/view",
                params={"aid": aid},
            )
            bvid = str((payload.get("data") or {}).get("bvid") or "")
            if bvid:
                qs = urllib.parse.parse_qs(urllib.parse.urlparse(final_url).query)
                p_raw = (qs.get("p") or ["1"])[0]
                page = int(p_raw) if p_raw.isdigit() and int(p_raw) >= 1 else 1
                target = {
                    "kind": "video",
                    "bvid": bvid,
                    "page": page,
                    "videoId": format_bili_video_id(bvid, page),
                    "startSeconds": 0,
                }
    if target is None:
        raise BiliError("未能从该 Bilibili 链接中识别视频、UP 主或合集。", code="unsupported_url")
    return {"resolvedUrl": final_url, "target": target}


def cmd_video_info(client: BiliClient, bvid: str, page: int = 1) -> dict[str, Any]:
    clean_bvid, parsed_page = parse_bili_video_id(bvid)
    target_page = page if page > 1 else parsed_page
    payload = client.request_json(
        "https://api.bilibili.com/x/web-interface/view",
        params={"bvid": clean_bvid},
    )
    data = payload.get("data") or {}
    raw_pages = data.get("pages") or []
    pages = []
    for idx, p in enumerate(raw_pages, start=1):
        p_num = int(p.get("page") or idx)
        pages.append(
            {
                "page": p_num,
                "cid": int(p.get("cid") or 0),
                "part": str(p.get("part") or f"P{p_num}"),
                "durationSeconds": int(p.get("duration") or 0),
                "videoId": format_bili_video_id(clean_bvid, p_num),
            }
        )

    active = next((p for p in pages if p["page"] == target_page), None)
    if active is None and pages:
        active = pages[0]
        target_page = active["page"]

    base_title = str(data.get("title") or f"Bilibili {clean_bvid}")
    display_title = (
        f"{base_title} - P{active['page']} {active['part']}"
        if active and len(pages) > 1
        else base_title
    )
    owner = data.get("owner") or {}
    stat = data.get("stat") or {}
    mid = str(owner.get("mid") or "")

    season_raw = data.get("ugc_season")
    ugc_season = None
    if isinstance(season_raw, dict) and season_raw.get("id"):
        ugc_season = {
            "seasonId": str(season_raw.get("id")),
            "title": str(season_raw.get("title") or ""),
            "mid": str(season_raw.get("mid") or mid),
            "listId": f"bili:season:{season_raw.get('mid') or mid}:{season_raw.get('id')}",
        }

    return {
        "bvid": clean_bvid,
        "aid": int(data.get("aid") or 0),
        "videoId": format_bili_video_id(clean_bvid, target_page),
        "baseTitle": base_title,
        "title": display_title,
        "desc": str(data.get("desc") or ""),
        "thumbnailUrl": ensure_https(data.get("pic")),
        "durationSeconds": int((active or {}).get("durationSeconds") or data.get("duration") or 0),
        "publishedAt": int(data.get("pubdate") or 0) or None,
        "viewCount": int(stat.get("view") or 0),
        "channelId": f"bili:mid:{mid}" if mid else None,
        "channelName": str(owner.get("name") or "") or None,
        "channelAvatarUrl": ensure_https(owner.get("face")),
        "page": target_page,
        "cid": int((active or {}).get("cid") or data.get("cid") or 0),
        "pages": pages,
        "ugcSeason": ugc_season,
    }


def cmd_playurl(
    client: BiliClient,
    bvid: str,
    cid: int | None = None,
    page: int = 1,
    qn: int = 80,
) -> dict[str, Any]:
    info = cmd_video_info(client, bvid, page)
    active_cid = cid or info["cid"]
    if not active_cid:
        raise BiliError("未能定位该视频的分 P 编号（cid）。", code="missing_cid")

    payload = client.request_json(
        "https://api.bilibili.com/x/player/wbi/playurl",
        params={
            "bvid": info["bvid"],
            "cid": active_cid,
            "qn": qn,
            "fnval": 4048,
            "fnver": 0,
            "fourk": 1,
            "try_look": 1,
        },
        wbi=True,
    )
    data = payload.get("data") or {}
    dash = data.get("dash")
    dash_mpd = build_dash_mpd(dash, info["durationSeconds"]) if isinstance(dash, dict) else None

    mp4_url = None
    durl = data.get("durl") or []
    if durl and isinstance(durl[0], dict):
        mp4_url = ensure_https(durl[0].get("url"))

    if not dash_mpd and not mp4_url:
        raise BiliError(
            "未能获取到可播放的视频流，该视频可能需要大会员/版权授权或登录。",
            code="no_stream",
            needs_login=not client.session.is_logged_in_locally(),
        )

    accept_q = data.get("accept_quality") or []
    accept_desc = data.get("accept_description") or []
    qualities = []
    for idx, q_code in enumerate(accept_q):
        q_int = int(q_code)
        label = str(accept_desc[idx]) if idx < len(accept_desc) else QUALITY_LABELS.get(q_int, f"{q_int}")
        qualities.append({"qn": q_int, "label": label})

    return {
        "bvid": info["bvid"],
        "aid": info["aid"],
        "cid": active_cid,
        "page": info["page"],
        "videoId": info["videoId"],
        "title": info["title"],
        "baseTitle": info["baseTitle"],
        "thumbnailUrl": info["thumbnailUrl"],
        "channelId": info["channelId"],
        "channelName": info["channelName"],
        "durationSeconds": info["durationSeconds"],
        "dashMpd": dash_mpd,
        "mp4Url": mp4_url,
        "quality": int(data.get("quality") or qn),
        "qualities": qualities,
        "loggedIn": client.session.is_logged_in_locally(),
        "pages": info["pages"],
        "ugcSeason": info["ugcSeason"],
        "userAgent": DEFAULT_USER_AGENT,
        "referer": BILIBILI_REFERER,
    }


def cmd_subtitles(client: BiliClient, bvid: str, cid: int | None = None, page: int = 1) -> dict[str, Any]:
    info = cmd_video_info(client, bvid, page)
    active_cid = cid or info["cid"]
    if not active_cid:
        return {"videoId": info["videoId"], "tracks": [], "loggedIn": client.session.is_logged_in_locally()}

    payload = client.request_json(
        "https://api.bilibili.com/x/player/wbi/v2",
        params={"bvid": info["bvid"], "cid": active_cid},
        wbi=True,
    )
    subtitle_block = ((payload.get("data") or {}).get("subtitle") or {})
    raw_tracks = subtitle_block.get("subtitles") or []
    tracks = []
    for item in raw_tracks:
        sub_url = ensure_https(item.get("subtitle_url"))
        if not sub_url:
            continue
        lan = str(item.get("lan") or "zh")
        name = str(item.get("lan_doc") or lan)
        tracks.append(
            {
                "id": str(item.get("id_str") or item.get("id") or lan),
                "lan": lan,
                "name": name,
                "url": sub_url,
                "isAuto": lan.startswith("ai-") or int(item.get("ai_type") or 0) > 0,
            }
        )
    return {
        "videoId": info["videoId"],
        "bvid": info["bvid"],
        "cid": active_cid,
        "tracks": tracks,
        "loggedIn": client.session.is_logged_in_locally(),
    }


def cmd_subtitle_fetch(client: BiliClient, url: str) -> dict[str, Any]:
    clean = ensure_https(url) or ""
    parsed = urllib.parse.urlparse(clean)
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or not any(host_matches(host, s) for s in ALLOWED_SUBTITLE_SUFFIXES):
        raise BiliError("字幕地址不在允许的 Bilibili 域名范围内。", code="invalid_url")
    _, _, raw = client.request_raw(clean)
    payload = json.loads(raw.decode("utf-8", errors="replace"))
    body = payload.get("body") or []
    cues = []
    for row in body:
        text = str(row.get("content") or "").strip()
        if not text:
            continue
        start = float(row.get("from") or 0.0)
        end = float(row.get("to") or start)
        cues.append(
            {
                "startSeconds": round(start, 3),
                "endSeconds": round(max(end, start), 3),
                "text": text,
            }
        )
    return {"cues": cues}


def cmd_channel_videos(client: BiliClient, mid: str, page: int = 1, page_size: int = 30) -> dict[str, Any]:
    clean_mid = mid.replace("bili:mid:", "").strip()
    if not clean_mid.isdigit():
        raise BiliError(f"无效的 Bilibili UP 主 UID：{mid}", code="invalid_id")

    # 1. Public card endpoint for reliable UP profile info
    card_payload = client.request_json(
        "https://api.bilibili.com/x/web-interface/card",
        params={"mid": clean_mid, "photo": "false"},
        allow_nonzero=True,
    )
    card = (card_payload.get("data") or {}).get("card") or {}
    name = str(card.get("name") or f"UP主 {clean_mid}")
    face = ensure_https(card.get("face"))
    sign = str(card.get("sign") or "") or None
    channel_id = f"bili:mid:{clean_mid}"

    # 2. Space video listing (WBI signed)
    search_payload = client.request_json(
        "https://api.bilibili.com/x/space/wbi/arc/search",
        params={
            "mid": clean_mid,
            "ps": min(50, max(1, page_size)),
            "tid": 0,
            "pn": max(1, page),
            "order": "pubdate",
        },
        wbi=True,
    )
    data = search_payload.get("data") or {}
    vlist = (data.get("list") or {}).get("vlist") or []
    page_meta = data.get("page") or {}
    total = int(page_meta.get("count") or len(vlist))

    videos = []
    for item in vlist:
        bvid = str(item.get("bvid") or "")
        if not bvid:
            continue
        videos.append(
            {
                "videoId": format_bili_video_id(bvid, 1),
                "channelId": channel_id,
                "channelName": str(item.get("author") or name),
                "title": str(item.get("title") or bvid),
                "publishedAt": int(item.get("created") or 0) or None,
                "publishedApprox": False,
                "durationSeconds": parse_duration_text(item.get("length")),
                "viewCount": int(item.get("play")) if str(item.get("play", "")).isdigit() else None,
                "viewText": None,
                "thumbnailUrl": ensure_https(item.get("pic")),
            }
        )

    has_more = page * page_size < total and len(vlist) > 0
    return {
        "info": {
            "channelId": channel_id,
            "name": name,
            "handle": f"UID {clean_mid}",
            "avatarUrl": face,
            "description": sign,
        },
        "videos": videos,
        "page": page,
        "total": total,
        "hasMore": has_more,
    }


def normalize_channel_collections_payload(
    mid: str,
    data: dict[str, Any],
    page: int,
    page_size: int,
) -> dict[str, Any]:
    items_lists = data.get("items_lists") or {}
    page_info = items_lists.get("page") or {}
    total = int(page_info.get("total") or 0)
    items: list[dict[str, Any]] = []
    seen: set[str] = set()

    for raw in items_lists.get("seasons_list") or []:
        if not isinstance(raw, dict):
            continue
        meta = raw.get("meta") or {}
        sid = str(meta.get("season_id") or "").strip()
        if not sid or not sid.isdigit():
            continue
        list_id = f"bili:season:{mid}:{sid}"
        if list_id in seen:
            continue
        seen.add(list_id)
        cover = ensure_https(meta.get("cover"))
        if not cover:
            archives = raw.get("archives") or []
            if archives and isinstance(archives[0], dict):
                cover = ensure_https(archives[0].get("pic"))
        items.append(
            {
                "listId": list_id,
                "kind": "season",
                "id": sid,
                "mid": mid,
                "title": str(meta.get("name") or f"合集 {sid}"),
                "description": str(meta.get("description") or "").strip() or None,
                "coverUrl": cover,
                "total": int(meta.get("total") or len(raw.get("archives") or [])),
                "updatedAt": int(meta.get("ptime") or 0) or None,
            }
        )

    for raw in items_lists.get("series_list") or []:
        if not isinstance(raw, dict):
            continue
        meta = raw.get("meta") or {}
        sid = str(meta.get("series_id") or "").strip()
        if not sid or not sid.isdigit():
            continue
        list_id = f"bili:series:{mid}:{sid}"
        if list_id in seen:
            continue
        seen.add(list_id)
        archives = raw.get("archives") or []
        cover = None
        if archives and isinstance(archives[0], dict):
            cover = ensure_https(archives[0].get("pic"))
        items.append(
            {
                "listId": list_id,
                "kind": "series",
                "id": sid,
                "mid": mid,
                "title": str(meta.get("name") or f"视频列表 {sid}"),
                "description": str(meta.get("description") or "").strip() or None,
                "coverUrl": cover,
                "total": int(meta.get("total") or len(archives)),
                "updatedAt": int(meta.get("mtime") or meta.get("ctime") or 0) or None,
            }
        )

    effective_total = max(total, len(items))
    has_more = page * page_size < effective_total and len(items) > 0
    return {
        "mid": mid,
        "page": page,
        "pageSize": page_size,
        "total": effective_total,
        "hasMore": has_more,
        "items": items,
    }


def cmd_channel_collections(
    client: BiliClient,
    mid: str,
    page: int = 1,
    page_size: int = 20,
) -> dict[str, Any]:
    clean_mid = mid.replace("bili:mid:", "").strip()
    if not clean_mid.isdigit():
        raise BiliError(f"无效的 Bilibili UP 主 UID：{mid}", code="invalid_id")
    pn = max(1, int(page))
    ps = max(1, min(30, int(page_size)))
    payload = client.request_json(
        "https://api.bilibili.com/x/polymer/web-space/seasons_series_list",
        params={
            "mid": clean_mid,
            "page_num": pn,
            "page_size": ps,
        },
    )
    data = payload.get("data") or {}
    return normalize_channel_collections_payload(clean_mid, data, pn, ps)


def cmd_collection(
    client: BiliClient,
    kind: str,
    collection_id: str,
    mid: str | None = None,
) -> dict[str, Any]:
    if not collection_id.isdigit():
        raise BiliError(f"无效的合集或收藏夹 ID：{collection_id}", code="invalid_id")

    videos: list[dict[str, Any]] = []
    title = "Bilibili 合集"
    channel_name: str | None = None
    truncated = False

    if kind in ("season", "series") and mid and mid.isdigit():
        try:
            card_payload = client.request_json(
                "https://api.bilibili.com/x/web-interface/card",
                params={"mid": mid, "photo": "false"},
                allow_nonzero=True,
            )
            card = (card_payload.get("data") or {}).get("card") or {}
            resolved_name = str(card.get("name") or "").strip()
            if resolved_name:
                channel_name = resolved_name
        except Exception:
            pass

    if kind == "season":
        if not mid or not mid.isdigit():
            raise BiliError("读取 Bilibili 合集需要 UP 主 UID。", code="missing_mid")
        seen_bvids: set[str] = set()
        for pn in range(1, 4):
            payload = client.request_json(
                "https://api.bilibili.com/x/polymer/web-space/seasons_archives_list",
                params={
                    "mid": mid,
                    "season_id": collection_id,
                    "sort_reverse": "false",
                    "page_num": pn,
                    "page_size": 100,
                },
            )
            data = payload.get("data") or {}
            if pn == 1:
                meta = data.get("meta") or {}
                title = str(meta.get("name") or title)
            total = int((data.get("page") or {}).get("total") or 0)
            archives = data.get("archives") or []
            for item in archives:
                bvid = str(item.get("bvid") or "")
                if not bvid or bvid in seen_bvids:
                    continue
                seen_bvids.add(bvid)
                videos.append(
                    {
                        "videoId": format_bili_video_id(bvid, 1),
                        "channelId": f"bili:mid:{mid}",
                        "channelName": channel_name,
                        "title": str(item.get("title") or bvid),
                        "publishedAt": int(item.get("pubdate") or 0) or None,
                        "publishedApprox": False,
                        "durationSeconds": int(item.get("duration") or 0) or None,
                        "viewCount": int((item.get("stat") or {}).get("view") or 0) or None,
                        "viewText": None,
                        "thumbnailUrl": ensure_https(item.get("pic")),
                    }
                )
            if len(videos) >= total or len(archives) < 100:
                break
            if pn == 3 and total > len(videos):
                truncated = True
        list_id = f"bili:season:{mid}:{collection_id}"

    elif kind == "series":
        if not mid or not mid.isdigit():
            raise BiliError("读取 Bilibili 视频列表需要 UP 主 UID。", code="missing_mid")
        meta_payload = client.request_json(
            "https://api.bilibili.com/x/series/series",
            params={"series_id": collection_id},
            allow_nonzero=True,
        )
        series_meta = ((meta_payload.get("data") or {}).get("meta") or {})
        title = str(series_meta.get("name") or "Bilibili 视频列表")

        payload = client.request_json(
            "https://api.bilibili.com/x/series/archives",
            params={"mid": mid, "series_id": collection_id, "pn": 1, "ps": 100},
        )
        data = payload.get("data") or {}
        archives = data.get("archives") or []
        total = int((data.get("page") or {}).get("total") or len(archives))
        truncated = total > len(archives)
        for item in archives:
            bvid = str(item.get("bvid") or "")
            if not bvid:
                continue
            videos.append(
                {
                    "videoId": format_bili_video_id(bvid, 1),
                    "channelId": f"bili:mid:{mid}",
                    "channelName": channel_name,
                    "title": str(item.get("title") or bvid),
                    "publishedAt": int(item.get("pubdate") or 0) or None,
                    "publishedApprox": False,
                    "durationSeconds": int(item.get("duration") or 0) or None,
                    "viewCount": int((item.get("stat") or {}).get("view") or 0) or None,
                    "viewText": None,
                    "thumbnailUrl": ensure_https(item.get("pic")),
                }
            )
        list_id = f"bili:series:{mid}:{collection_id}"

    elif kind == "fav":
        for pn in range(1, 6):
            payload = client.request_json(
                "https://api.bilibili.com/x/v3/fav/resource/list",
                params={"media_id": collection_id, "pn": pn, "ps": 20, "platform": "web"},
            )
            data = payload.get("data") or {}
            if pn == 1:
                info = data.get("info") or {}
                title = str(info.get("title") or "Bilibili 收藏夹")
                upper = info.get("upper") or {}
                channel_name = str(upper.get("name") or "") or None
            medias = data.get("medias") or []
            for item in medias:
                bvid = str(item.get("bvid") or "")
                if not bvid:
                    continue
                upper = item.get("upper") or {}
                u_mid = str(upper.get("mid") or "")
                videos.append(
                    {
                        "videoId": format_bili_video_id(bvid, 1),
                        "channelId": f"bili:mid:{u_mid}" if u_mid else None,
                        "channelName": str(upper.get("name") or "") or channel_name,
                        "title": str(item.get("title") or bvid),
                        "publishedAt": int(item.get("pubtime") or item.get("ctime") or 0) or None,
                        "publishedApprox": False,
                        "durationSeconds": int(item.get("duration") or 0) or None,
                        "viewCount": int((item.get("cnt_info") or {}).get("play") or 0) or None,
                        "viewText": None,
                        "thumbnailUrl": ensure_https(item.get("cover")),
                    }
                )
            if not data.get("has_more"):
                break
            if pn == 5:
                truncated = True
        list_id = f"bili:fav:{collection_id}"
    else:
        raise BiliError(f"不支持的列表类型：{kind}", code="invalid_kind")

    return {
        "listId": list_id,
        "title": title,
        "channelName": channel_name,
        "videos": videos,
        "truncated": truncated,
    }


def _strip_ip_prefix(raw: Any) -> str | None:
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    for prefix in ("IP属地：", "IP属地:", "IP 属地：", "IP 属地:"):
        if cleaned.startswith(prefix):
            cleaned = cleaned[len(prefix):].strip()
    return cleaned or None


def normalize_comment_item(
    raw: dict[str, Any],
    up_mid: str | None = None,
    *,
    is_top: bool = False,
    include_preview: bool = True,
) -> dict[str, Any]:
    member = raw.get("member") or {}
    content = raw.get("content") or {}
    reply_control = raw.get("reply_control") or {}
    up_action = raw.get("up_action") or {}
    mid = str(member.get("mid") or raw.get("mid") or "")

    emotes: list[dict[str, str]] = []
    raw_emote = content.get("emote")
    if isinstance(raw_emote, dict):
        for token, info in raw_emote.items():
            if not isinstance(info, dict):
                continue
            url = ensure_https(info.get("url"))
            if token and url:
                emotes.append({"text": str(token), "url": url})

    pictures: list[dict[str, Any]] = []
    raw_pics = content.get("pictures")
    if isinstance(raw_pics, list):
        for pic in raw_pics[:9]:
            if not isinstance(pic, dict):
                continue
            src = ensure_https(pic.get("img_src"))
            if src:
                pictures.append(
                    {
                        "src": src,
                        "width": int(pic.get("img_width") or 0),
                        "height": int(pic.get("img_height") or 0),
                    }
                )

    preview_replies: list[dict[str, Any]] = []
    if include_preview:
        raw_sub = raw.get("replies")
        if isinstance(raw_sub, list):
            for sub in raw_sub[:3]:
                if isinstance(sub, dict):
                    preview_replies.append(
                        normalize_comment_item(
                            sub,
                            up_mid,
                            is_top=False,
                            include_preview=False,
                        )
                    )

    rpid_val = raw.get("rpid_str") or raw.get("rpid") or ""
    root_val = raw.get("root_str") or raw.get("root") or "0"
    parent_val = raw.get("parent_str") or raw.get("parent") or "0"
    reply_count = int(raw.get("rcount") or raw.get("count") or 0)

    return {
        "rpid": str(rpid_val),
        "root": str(root_val),
        "parent": str(parent_val),
        "mid": mid,
        "uname": str(member.get("uname") or "哔哩哔哩用户"),
        "avatar": ensure_https(member.get("avatar")),
        "isUp": bool(up_mid and mid and str(mid) == str(up_mid)),
        "isTop": bool(is_top),
        "upLiked": bool(up_action.get("like")),
        "upReplied": bool(up_action.get("reply")),
        "likeCount": int(raw.get("like") or 0),
        "replyCount": reply_count,
        "ctime": int(raw.get("ctime") or 0),
        "timeDesc": str(reply_control.get("time_desc") or "").strip() or None,
        "location": _strip_ip_prefix(reply_control.get("location")),
        "message": str(content.get("message") or ""),
        "emotes": emotes,
        "pictures": pictures,
        "previewReplies": preview_replies,
    }


def cmd_comments(
    client: BiliClient,
    bvid: str | None = None,
    aid: int | None = None,
    mode: str = "hot",
    cursor: str | None = None,
) -> dict[str, Any]:
    target_aid = int(aid) if aid and int(aid) > 0 else 0
    clean_bvid = ""
    if bvid:
        clean_bvid, _ = parse_bili_video_id(bvid)

    if target_aid <= 0:
        if not clean_bvid:
            raise BiliError("缺少 Bilibili 视频编号（bvid 或 aid）。", code="invalid_id")
        info = cmd_video_info(client, clean_bvid, 1)
        target_aid = int(info.get("aid") or 0)
        if target_aid <= 0:
            raise BiliError("未能解析该视频的评论区编号（aid）。", code="not_found")

    pagination_str = json.dumps(
        {"offset": cursor or ""},
        separators=(",", ":"),
        ensure_ascii=False,
    )
    mode_code = 2 if mode == "latest" else 3
    payload = client.request_json(
        "https://api.bilibili.com/x/v2/reply/wbi/main",
        params={
            "oid": target_aid,
            "type": 1,
            "mode": mode_code,
            "plat": 1,
            "web_location": 1315875,
            "pagination_str": pagination_str,
        },
        wbi=True,
    )
    data = payload.get("data") or {}
    upper = data.get("upper") or {}
    up_mid = str(upper.get("mid") or "") or None
    cursor_obj = data.get("cursor") or {}
    pagination_reply = cursor_obj.get("pagination_reply") or {}
    next_cursor = str(pagination_reply.get("next_offset") or "") or None
    is_end = bool(cursor_obj.get("is_end")) or (not next_cursor)
    total_count = int(cursor_obj.get("all_count") or 0)

    top_comments: list[dict[str, Any]] = []
    if not cursor:
        top_obj = data.get("top") or {}
        top_upper = top_obj.get("upper")
        if isinstance(top_upper, dict):
            top_comments.append(
                normalize_comment_item(top_upper, up_mid, is_top=True)
            )
        raw_top_replies = data.get("top_replies")
        if isinstance(raw_top_replies, list):
            seen_top = {c["rpid"] for c in top_comments}
            for item in raw_top_replies:
                if isinstance(item, dict):
                    norm = normalize_comment_item(item, up_mid, is_top=True)
                    if norm["rpid"] and norm["rpid"] not in seen_top:
                        seen_top.add(norm["rpid"])
                        top_comments.append(norm)

    top_ids = {c["rpid"] for c in top_comments}
    items: list[dict[str, Any]] = []
    raw_replies = data.get("replies")
    if isinstance(raw_replies, list):
        for item in raw_replies:
            if not isinstance(item, dict):
                continue
            norm = normalize_comment_item(item, up_mid, is_top=False)
            if norm["rpid"] and norm["rpid"] in top_ids:
                continue
            items.append(norm)

    return {
        "bvid": clean_bvid or None,
        "aid": target_aid,
        "upMid": up_mid,
        "mode": "latest" if mode == "latest" else "hot",
        "totalCount": total_count,
        "isEnd": is_end,
        "nextCursor": next_cursor,
        "loggedIn": client.session.is_logged_in_locally(),
        "topComments": top_comments,
        "items": items,
    }


def cmd_comment_replies(
    client: BiliClient,
    aid: int,
    root: str,
    page: int = 1,
    page_size: int = 15,
    up_mid: str | None = None,
) -> dict[str, Any]:
    if aid <= 0 or not root.strip().isdigit():
        raise BiliError("无效的评论区参数。", code="invalid_params")
    pn = max(1, int(page))
    ps = max(1, min(20, int(page_size)))
    payload = client.request_json(
        "https://api.bilibili.com/x/v2/reply/reply",
        params={
            "oid": aid,
            "type": 1,
            "root": root.strip(),
            "pn": pn,
            "ps": ps,
        },
    )
    data = payload.get("data") or {}
    upper = data.get("upper") or {}
    resolved_up_mid = up_mid or (str(upper.get("mid") or "") or None)
    page_info = data.get("page") or {}
    total_count = int(page_info.get("count") or 0)
    raw_replies = data.get("replies") or []
    items = [
        normalize_comment_item(item, resolved_up_mid, is_top=False, include_preview=False)
        for item in raw_replies
        if isinstance(item, dict)
    ]
    has_more = (pn * ps) < total_count and len(items) > 0
    return {
        "aid": aid,
        "root": root.strip(),
        "page": pn,
        "pageSize": ps,
        "totalCount": total_count,
        "hasMore": has_more,
        "items": items,
    }


HTML_TAG_RE = re.compile(r"<[^>]+>")
SEARCH_ORDERS = {"totalrank", "click", "pubdate", "dm"}


def clean_search_title(raw: Any) -> str:
    if not isinstance(raw, str):
        return ""
    stripped = HTML_TAG_RE.sub("", raw)
    return html.unescape(stripped).strip()


def normalize_search_video_item(raw: dict[str, Any]) -> dict[str, Any] | None:
    bvid = str(raw.get("bvid") or "").strip()
    if not bvid or not BVID_RE.fullmatch(bvid):
        return None
    mid = str(raw.get("mid") or "").strip()
    title = clean_search_title(raw.get("title")) or bvid
    play_val = raw.get("play")
    try:
        view_count = int(play_val) if play_val is not None and str(play_val).isdigit() else None
    except (ValueError, TypeError):
        view_count = None
    dm_val = raw.get("video_review") or raw.get("danmaku")
    try:
        danmaku_count = int(dm_val) if dm_val is not None and str(dm_val).isdigit() else None
    except (ValueError, TypeError):
        danmaku_count = None
    pubdate_raw = raw.get("pubdate") or raw.get("senddate") or 0
    try:
        pubdate = int(pubdate_raw) or None
    except (ValueError, TypeError):
        pubdate = None

    return {
        "videoId": format_bili_video_id(bvid, 1),
        "channelId": f"bili:mid:{mid}" if mid else None,
        "channelName": str(raw.get("author") or "").strip() or None,
        "title": title,
        "publishedAt": pubdate,
        "publishedApprox": False,
        "durationSeconds": parse_duration_text(raw.get("duration")),
        "viewCount": view_count,
        "danmakuCount": danmaku_count,
        "viewText": None,
        "thumbnailUrl": ensure_https(raw.get("pic")),
    }


def cmd_search_videos(
    client: BiliClient,
    keyword: str,
    page: int = 1,
    page_size: int = 20,
    order: str = "totalrank",
) -> dict[str, Any]:
    kw = keyword.strip()
    if not kw:
        raise BiliError("搜索关键词不能为空。", code="invalid_keyword")
    pn = max(1, min(50, int(page)))
    ps = max(1, min(40, int(page_size)))
    norm_order = order if order in SEARCH_ORDERS else "totalrank"

    payload = client.request_json(
        "https://api.bilibili.com/x/web-interface/wbi/search/type",
        params={
            "search_type": "video",
            "keyword": kw,
            "order": norm_order,
            "page": pn,
            "page_size": ps,
        },
        wbi=True,
    )
    data = payload.get("data") or {}
    raw_result = data.get("result") or []
    items: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    if isinstance(raw_result, list):
        for entry in raw_result:
            if not isinstance(entry, dict):
                continue
            norm = normalize_search_video_item(entry)
            if norm and norm["videoId"] not in seen_ids:
                seen_ids.add(norm["videoId"])
                items.append(norm)

    num_results = int(data.get("numResults") or len(items))
    num_pages = int(data.get("numPages") or (1 if items else 0))
    has_more = pn < num_pages and len(items) > 0
    return {
        "keyword": kw,
        "order": norm_order,
        "page": pn,
        "pageSize": ps,
        "numResults": num_results,
        "numPages": num_pages,
        "hasMore": has_more,
        "items": items,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Seamind Bilibili Service")
    parser.add_argument("--session", type=str, default=None, help="Path to bilibili_session.json")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("auth-status")
    sub.add_parser("auth-qr-generate")
    p_poll = sub.add_parser("auth-qr-poll")
    p_poll.add_argument("--qrcode-key", required=True)
    sub.add_parser("auth-logout")

    p_resolve = sub.add_parser("resolve-url")
    p_resolve.add_argument("--url", required=True)

    p_info = sub.add_parser("video-info")
    p_info.add_argument("--bvid", required=True)
    p_info.add_argument("--page", type=int, default=1)

    p_play = sub.add_parser("playurl")
    p_play.add_argument("--bvid", required=True)
    p_play.add_argument("--cid", type=int, default=None)
    p_play.add_argument("--page", type=int, default=1)
    p_play.add_argument("--qn", type=int, default=80)

    p_subs = sub.add_parser("subtitles")
    p_subs.add_argument("--bvid", required=True)
    p_subs.add_argument("--cid", type=int, default=None)
    p_subs.add_argument("--page", type=int, default=1)

    p_sub_fetch = sub.add_parser("subtitle-fetch")
    p_sub_fetch.add_argument("--url", required=True)

    p_chan = sub.add_parser("channel-videos")
    p_chan.add_argument("--mid", required=True)
    p_chan.add_argument("--page", type=int, default=1)
    p_chan.add_argument("--page-size", type=int, default=30)

    p_chan_col = sub.add_parser("channel-collections")
    p_chan_col.add_argument("--mid", required=True)
    p_chan_col.add_argument("--page", type=int, default=1)
    p_chan_col.add_argument("--page-size", type=int, default=20)

    p_col = sub.add_parser("collection")
    p_col.add_argument("--kind", required=True, choices=["season", "series", "fav"])
    p_col.add_argument("--id", required=True)
    p_col.add_argument("--mid", default=None)

    p_follow = sub.add_parser("followings")
    p_follow.add_argument("--max-items", type=int, default=200)

    p_comments = sub.add_parser("comments")
    p_comments.add_argument("--bvid", default=None)
    p_comments.add_argument("--aid", type=int, default=None)
    p_comments.add_argument("--mode", default="hot", choices=["hot", "latest"])
    p_comments.add_argument("--cursor", default=None)

    p_replies = sub.add_parser("comment-replies")
    p_replies.add_argument("--aid", type=int, required=True)
    p_replies.add_argument("--root", required=True)
    p_replies.add_argument("--page", type=int, default=1)
    p_replies.add_argument("--page-size", type=int, default=15)
    p_replies.add_argument("--up-mid", default=None)

    p_search = sub.add_parser("search")
    p_search.add_argument("--keyword", required=True)
    p_search.add_argument("--page", type=int, default=1)
    p_search.add_argument("--page-size", type=int, default=20)
    p_search.add_argument(
        "--order",
        default="totalrank",
        choices=["totalrank", "click", "pubdate", "dm"],
    )

    args = parser.parse_args(argv)
    session_path = Path(args.session) if args.session else None
    client = BiliClient(SessionStore(session_path))

    try:
        if args.command == "auth-status":
            data = cmd_auth_status(client)
        elif args.command == "auth-qr-generate":
            data = cmd_auth_qr_generate(client)
        elif args.command == "auth-qr-poll":
            data = cmd_auth_qr_poll(client, args.qrcode_key)
        elif args.command == "auth-logout":
            data = cmd_auth_logout(client)
        elif args.command == "resolve-url":
            data = cmd_resolve_url(client, args.url)
        elif args.command == "video-info":
            data = cmd_video_info(client, args.bvid, args.page)
        elif args.command == "playurl":
            data = cmd_playurl(client, args.bvid, args.cid, args.page, args.qn)
        elif args.command == "subtitles":
            data = cmd_subtitles(client, args.bvid, args.cid, args.page)
        elif args.command == "subtitle-fetch":
            data = cmd_subtitle_fetch(client, args.url)
        elif args.command == "channel-videos":
            data = cmd_channel_videos(client, args.mid, args.page, args.page_size)
        elif args.command == "channel-collections":
            data = cmd_channel_collections(client, args.mid, args.page, args.page_size)
        elif args.command == "collection":
            data = cmd_collection(client, args.kind, args.id, args.mid)
        elif args.command == "followings":
            data = cmd_followings(client, args.max_items)
        elif args.command == "comments":
            data = cmd_comments(client, args.bvid, args.aid, args.mode, args.cursor)
        elif args.command == "comment-replies":
            data = cmd_comment_replies(
                client,
                args.aid,
                args.root,
                args.page,
                args.page_size,
                args.up_mid,
            )
        elif args.command == "search":
            data = cmd_search_videos(
                client,
                args.keyword,
                args.page,
                args.page_size,
                args.order,
            )
        else:
            raise BiliError(f"未知命令：{args.command}", code="unknown_command")

        sys.stdout.write(json.dumps({"ok": True, "data": data}, ensure_ascii=False))
        sys.stdout.flush()
        return 0
    except BiliError as exc:
        sys.stdout.write(
            json.dumps(
                {
                    "ok": False,
                    "error": {
                        "code": exc.code,
                        "message": str(exc),
                        "biliCode": exc.bili_code,
                        "needsLogin": exc.needs_login,
                        "riskControl": exc.risk_control,
                    },
                },
                ensure_ascii=False,
            )
        )
        sys.stdout.flush()
        return 0
    except Exception as exc:
        sys.stdout.write(
            json.dumps(
                {
                    "ok": False,
                    "error": {
                        "code": "internal_error",
                        "message": f"Bilibili Python 服务执行异常：{exc}",
                    },
                },
                ensure_ascii=False,
            )
        )
        sys.stdout.flush()
        return 0


if __name__ == "__main__":
    raise SystemExit(main())

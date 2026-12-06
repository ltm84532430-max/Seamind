//! ISP diagnostic report exporter: self-contained HTML (with inline SVG timeline + optional
//! route map PNG), formula-injection-safe CSV, and structured JSON.

use super::types::{Bucket, HopStatus, RouteChangeKind, TraceSnapshot};
use chrono::{DateTime, Local, Utc};
use serde_json::json;
use std::fmt::Write as _;

pub fn format_ts_local(ts_ms: i64) -> String {
    DateTime::<Utc>::from_timestamp_millis(ts_ms)
        .map(|dt| dt.with_timezone(&Local).format("%Y-%m-%d %H:%M:%S").to_string())
        .unwrap_or_else(|| ts_ms.to_string())
}

pub fn status_label_zh(status: HopStatus) -> &'static str {
    match status {
        HopStatus::Ok => "正常",
        HopStatus::Silent => "静默不回 ICMP",
        HopStatus::RateLimited => "控制面限速",
        HopStatus::Lossy => "丢包",
        HopStatus::NoReply => "无响应",
        HopStatus::Unreachable => "目标不可达",
    }
}

/// Defang spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`) and quote per RFC 4180.
pub fn csv_field(raw: &str) -> String {
    let defanged;
    let s = if raw.starts_with(['=', '+', '-', '@', '\t', '\r']) {
        defanged = format!("'{raw}");
        defanged.as_str()
    } else {
        raw
    };
    if s.contains([',', '"', '\n']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

pub fn export_csv(trace: &TraceSnapshot) -> String {
    let mut out = String::from(
        "target,ttl,address,rdns,place,network,status,loss_origin,loss_pct,sent,recv,last_ms,avg_ms,min_ms,max_ms,jitter_ms,physics_verdict\n",
    );
    for h in &trace.hops {
        let place = h
            .geo
            .as_ref()
            .map(format_place)
            .unwrap_or_default();
        let network = h
            .geo
            .as_ref()
            .map(format_network)
            .unwrap_or_default();
        let physics = h
            .geo
            .as_ref()
            .and_then(|g| g.verdict)
            .map(|v| format!("{v:?}").to_lowercase())
            .unwrap_or_default();
        let _ = writeln!(
            out,
            "{},{},{},{},{},{},{},{},{:.2},{},{},{},{},{},{},{},{}",
            csv_field(&trace.host),
            h.ttl,
            csv_field(h.addr.as_deref().unwrap_or("")),
            csv_field(h.name.as_deref().unwrap_or("")),
            csv_field(&place),
            csv_field(&network),
            csv_field(status_label_zh(h.status)),
            if h.is_loss_origin { "yes" } else { "no" },
            h.loss_pct,
            h.sent,
            h.recv,
            opt_f64(h.last_ms),
            opt_f64(h.avg_ms),
            opt_f64(h.min_ms),
            opt_f64(h.max_ms),
            opt_f64(h.jitter_ms),
            csv_field(&physics),
        );
    }
    out
}

pub fn export_json(trace: &TraceSnapshot) -> String {
    let payload = json!({
        "generator": "Seamind NetTrace (Whilo-Trace Engine)",
        "generatedAt": format_ts_local(trace.now_ms),
        "mode": trace.mode,
        "target": {
            "host": trace.host,
            "destinationIp": trace.dst,
            "probe": trace.probe,
            "intervalMs": trace.interval_ms,
        },
        "window": {
            "fromMs": trace.from_ms,
            "toMs": trace.to_ms,
            "fromLocal": format_ts_local(trace.from_ms),
            "toLocal": format_ts_local(trace.to_ms),
            "bucketMs": trace.bucket_ms,
        },
        "verdict": trace.verdict,
        "findings": trace.findings,
        "home": trace.home,
        "hops": trace.hops,
        "changes": trace.changes,
        "timeline": trace.dest_buckets,
    });
    serde_json::to_string_pretty(&payload).unwrap_or_else(|_| "{}".to_string())
}

pub fn export_html(trace: &TraceSnapshot, map_png_data_url: Option<&str>) -> String {
    let mut html = String::with_capacity(12_288);
    let mode_tag = if trace.mode == super::types::NetTraceMode::Sim {
        "模拟演练数据"
    } else {
        "真实网络探测"
    };
    let _ = write!(
        html,
        r#"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>网络路径诊断报告 · {host}</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif; margin: 0; padding: 28px; background: #f8fafc; color: #0f172a; line-height: 1.55; }}
  .wrap {{ max-width: 1080px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 28px; }}
  header {{ display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 20px; gap: 16px; flex-wrap: wrap; }}
  h1 {{ margin: 0; font-size: 20px; }}
  .meta {{ color: #475569; font-size: 13px; margin-top: 4px; }}
  .badge {{ display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; background: #e2e8f0; color: #334155; }}
  .findings {{ background: #f1f5f9; border-left: 4px solid #0ea5e9; padding: 12px 16px; border-radius: 6px; margin-bottom: 20px; }}
  .findings ul {{ margin: 6px 0 0; padding-left: 18px; }}
  .section-title {{ font-size: 15px; font-weight: 600; margin: 22px 0 10px; }}
  .svg-box {{ border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px; background: #ffffff; }}
  .map-img {{ width: 100%; border-radius: 8px; border: 1px solid #e2e8f0; display: block; }}
  table {{ width: 100%; border-collapse: collapse; font-size: 12.5px; }}
  th, td {{ text-align: left; padding: 7px 8px; border-bottom: 1px solid #e2e8f0; }}
  th {{ background: #f8fafc; color: #475569; font-weight: 600; }}
  .num {{ text-align: right; font-variant-numeric: tabular-nums; font-family: ui-monospace, SFMono-Regular, monospace; }}
  .origin {{ background: #fef2f2; }}
  .st-ok {{ color: #15803d; }}
  .st-lossy, .st-no_reply, .st-unreachable {{ color: #dc2626; font-weight: 600; }}
  .st-rate_limited {{ color: #b45309; }}
  .st-silent {{ color: #64748b; }}
  .sub {{ display: block; color: #64748b; font-size: 11px; }}
  footer {{ margin-top: 24px; padding-top: 12px; border-top: 1px solid #e2e8f0; color: #64748b; font-size: 12px; }}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>ISP 网络路径诊断报告 · {host}</h1>
      <div class="meta">目标 IP：{dst} · 探测协议：ICMP Echo · 采样间隔：{interval:.1}s · 统计时段：{from_s} ~ {to_s}</div>
    </div>
    <span class="badge">{mode_tag}</span>
  </header>
"#,
        host = escape_html(&trace.host),
        dst = escape_html(trace.dst.as_deref().unwrap_or("未解析")),
        interval = trace.interval_ms as f64 / 1000.0,
        from_s = escape_html(&format_ts_local(trace.from_ms)),
        to_s = escape_html(&format_ts_local(trace.to_ms)),
        mode_tag = mode_tag,
    );

    if !trace.findings.is_empty() {
        html.push_str("<div class=\"findings\"><strong>诊断结论</strong><ul>");
        for line in &trace.findings {
            let _ = write!(html, "<li>{}</li>", escape_html(line));
        }
        html.push_str("</ul></div>");
    }

    html.push_str("<div class=\"section-title\">目标端延迟与丢包时间线</div><div class=\"svg-box\">");
    html.push_str(&render_timeline_svg(&trace.dest_buckets));
    html.push_str("</div>");

    if let Some(data_url) = map_png_data_url.filter(|u| u.starts_with("data:image/png;base64,")) {
        let _ = write!(
            html,
            "<div class=\"section-title\">路由地理轨迹图</div><img class=\"map-img\" src=\"{}\" alt=\"Route Map\" />",
            escape_html(data_url)
        );
    }

    html.push_str("<div class=\"section-title\">逐跳统计明细</div><table><thead><tr>");
    html.push_str("<th>跳数</th><th>IP / 反向域名</th><th>位置与自治系统</th><th>状态</th><th class=\"num\">丢包%</th><th class=\"num\">发/收</th><th class=\"num\">均/最小/最大 (ms)</th><th class=\"num\">抖动 (ms)</th>");
    html.push_str("</tr></thead><tbody>");

    for h in &trace.hops {
        let row_cls = if h.is_loss_origin { " class=\"origin\"" } else { "" };
        let st_cls = match h.status {
            HopStatus::Ok => "st-ok",
            HopStatus::Silent => "st-silent",
            HopStatus::RateLimited => "st-rate_limited",
            HopStatus::Lossy => "st-lossy",
            HopStatus::NoReply => "st-no_reply",
            HopStatus::Unreachable => "st-unreachable",
        };
        let geo_place = h.geo.as_ref().map(format_place).unwrap_or_default();
        let geo_net = h.geo.as_ref().map(format_network).unwrap_or_default();
        let origin_badge = if h.is_loss_origin { " [丢包起点]" } else { "" };
        let _ = write!(
            html,
            "<tr{row_cls}><td>#{ttl}{dest}</td><td>{ip}{rdns}</td><td>{place}{net}</td><td class=\"{st_cls}\">{st}{origin_badge}</td><td class=\"num\">{loss:.1}%</td><td class=\"num\">{sent}/{recv}</td><td class=\"num\">{avg} / {min} / {max}</td><td class=\"num\">{jit}</td></tr>",
            row_cls = row_cls,
            ttl = h.ttl,
            dest = if h.dest { " (目标)" } else { "" },
            ip = escape_html(h.addr.as_deref().unwrap_or("*")),
            rdns = h
                .name
                .as_deref()
                .map(|n| format!("<span class=\"sub\">{}</span>", escape_html(n)))
                .unwrap_or_default(),
            place = escape_html(&geo_place),
            net = if geo_net.is_empty() {
                String::new()
            } else {
                format!("<span class=\"sub\">{}</span>", escape_html(&geo_net))
            },
            st_cls = st_cls,
            st = status_label_zh(h.status),
            origin_badge = origin_badge,
            loss = h.loss_pct,
            sent = h.sent,
            recv = h.recv,
            avg = opt_ms(h.avg_ms),
            min = opt_ms(h.min_ms),
            max = opt_ms(h.max_ms),
            jit = opt_ms(h.jitter_ms),
        );
    }
    html.push_str("</tbody></table>");

    if !trace.changes.is_empty() {
        html.push_str("<div class=\"section-title\">窗口内路由变更记录</div><ul>");
        for c in &trace.changes {
            let desc = match c.kind {
                RouteChangeKind::Address => format!(
                    "目标解析 IP 变更：{} → {}",
                    c.before.as_deref().unwrap_or("?"),
                    c.after.as_deref().unwrap_or("?")
                ),
                RouteChangeKind::Length => format!(
                    "路径跳数变化：{} 跳 → {} 跳",
                    c.before_len.unwrap_or(0),
                    c.after_len.unwrap_or(0)
                ),
                RouteChangeKind::Router => format!(
                    "第 {} 跳路由器切换：{} → {}",
                    c.ttl.unwrap_or(0),
                    c.before.as_deref().unwrap_or("?"),
                    c.after.as_deref().unwrap_or("?")
                ),
            };
            let _ = write!(
                html,
                "<li><code>{}</code> · {}</li>",
                escape_html(&format_ts_local(c.ts_ms)),
                escape_html(&desc)
            );
        }
        html.push_str("</ul>");
    }

    let _ = write!(
        html,
        "<footer>生成时间：{} · 由 Seamind 开发工作台 · 网络追踪模块（移植自 Whilo-Trace 核心引擎）生成</footer></div></body></html>",
        escape_html(&format_ts_local(trace.now_ms))
    );
    html
}

fn render_timeline_svg(buckets: &[Bucket]) -> String {
    let w = 960.0f64;
    let h = 210.0f64;
    let pad_l = 46.0;
    let pad_r = 12.0;
    let pad_t = 14.0;
    let pad_b = 22.0;
    let plot_w = w - pad_l - pad_r;
    let plot_h = h - pad_t - pad_b;

    let max_ms = buckets
        .iter()
        .filter_map(|b| b.max_ms.or(b.avg_ms))
        .fold(10.0f64, f64::max)
        * 1.12;
    let n = buckets.len().max(1);
    let bw = plot_w / n as f64;

    let y_of = |ms: f64| pad_t + plot_h * (1.0 - (ms / max_ms).clamp(0.0, 1.0));
    let mut svg = format!(
        "<svg viewBox=\"0 0 {w} {h}\" width=\"100%\" height=\"210\" xmlns=\"http://www.w3.org/2000/svg\">"
    );
    // Horizontal grid lines
    for frac in [0.0, 0.5, 1.0] {
        let y = pad_t + plot_h * frac;
        let val = max_ms * (1.0 - frac);
        let _ = write!(
            svg,
            "<line x1=\"{pad_l}\" y1=\"{y:.1}\" x2=\"{}\" y2=\"{y:.1}\" stroke=\"#e2e8f0\" stroke-width=\"1\" /><text x=\"{}\" y=\"{:.1}\" font-size=\"10\" fill=\"#64748b\" text-anchor=\"end\">{val:.0}ms</text>",
            w - pad_r,
            pad_l - 6.0,
            y + 3.0
        );
    }
    // Loss bars & partial ticks
    for (i, b) in buckets.iter().enumerate() {
        let x = pad_l + i as f64 * bw;
        if b.lost_path > 0 {
            let ratio = f64::from(b.lost_path) / f64::from(b.sent.max(1));
            let op = 0.28 + 0.65 * ratio;
            let _ = write!(
                svg,
                "<rect x=\"{x:.1}\" y=\"{pad_t}\" width=\"{:.1}\" height=\"{plot_h}\" fill=\"#ef4444\" fill-opacity=\"{op:.2}\" />",
                bw.max(1.5)
            );
        } else if b.lost_partial > 0 {
            let _ = write!(
                svg,
                "<rect x=\"{x:.1}\" y=\"{:.1}\" width=\"{:.1}\" height=\"7\" fill=\"#f59e0b\" />",
                pad_t + plot_h - 7.0,
                (bw * 0.65).max(1.5)
            );
        }
    }
    // Avg polyline segments (split on gaps)
    let mut seg = String::new();
    for (i, b) in buckets.iter().enumerate() {
        if let Some(avg) = b.avg_ms {
            let x = pad_l + (i as f64 + 0.5) * bw;
            let y = y_of(avg);
            let _ = write!(seg, "{x:.1},{y:.1} ");
        } else if !seg.is_empty() {
            let _ = write!(
                svg,
                "<polyline fill=\"none\" stroke=\"#0ea5e9\" stroke-width=\"1.8\" points=\"{}\" />",
                seg.trim()
            );
            seg.clear();
        }
    }
    if !seg.is_empty() {
        let _ = write!(
            svg,
            "<polyline fill=\"none\" stroke=\"#0ea5e9\" stroke-width=\"1.8\" points=\"{}\" />",
            seg.trim()
        );
    }
    svg.push_str("</svg>");
    svg
}

fn format_place(g: &super::types::HopGeo) -> String {
    match g.level {
        super::types::GeoLevel::Own => "本地/运营商内网".to_string(),
        super::types::GeoLevel::City => match (&g.city, &g.cc) {
            (Some(c), Some(cc)) => format!("{c}, {cc}"),
            (Some(c), None) => c.clone(),
            _ => String::new(),
        },
        super::types::GeoLevel::Country => g.country.clone().or_else(|| g.cc.clone()).unwrap_or_default(),
        super::types::GeoLevel::None => String::new(),
    }
}

fn format_network(g: &super::types::HopGeo) -> String {
    match (g.asn, &g.as_org) {
        (Some(asn), Some(org)) => format!("AS{asn} {org}"),
        (Some(asn), None) => format!("AS{asn}"),
        (None, Some(org)) => org.clone(),
        (None, None) => String::new(),
    }
}

fn opt_f64(v: Option<f64>) -> String {
    v.map(|x| format!("{x:.2}")).unwrap_or_default()
}

fn opt_ms(v: Option<f64>) -> String {
    v.map(|x| format!("{x:.1}")).unwrap_or_else(|| "—".to_string())
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

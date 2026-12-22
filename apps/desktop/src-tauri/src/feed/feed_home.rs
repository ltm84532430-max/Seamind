use crate::feed_store::{create_category, map_row_to_article, FeedArticle};
use regex::{Regex, RegexBuilder};
use rusqlite::functions::FunctionFlags;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};

const HALF_LIFE_SECONDS: f64 = 64_800.0;
const ARTICLES_PER_BAND: usize = 24;
const ARCHIVE_WINDOW_SECONDS: i64 = 7 * 86_400;
const LAYOUTS: [&str; 6] = [
    "auto",
    "cards",
    "mosaic",
    "magazine",
    "compact",
    "headlines",
];

enum Rule {
    Text(String),
    Pattern(Regex),
}

fn parse_rules(input: &str, name: &str) -> Result<Vec<Rule>, String> {
    if input.len() > 16_384 || input.lines().count() > 100 {
        return Err(format!("{name}最多 100 行且不能超过 16 KB"));
    }
    input
        .lines()
        .enumerate()
        .filter(|(_, line)| !line.trim().is_empty())
        .map(|(index, raw)| {
            let line = raw.trim();
            let Some(pattern) = line.strip_prefix('/') else {
                return Ok(Rule::Text(line.to_lowercase()));
            };
            let (body, flags) = pattern
                .rsplit_once('/')
                .filter(|(body, flags)| !body.is_empty() && ["", "i"].contains(flags))
                .ok_or_else(|| format!("{name}第 {} 行应使用 /表达式/ 或 /表达式/i", index + 1))?;
            RegexBuilder::new(body)
                .case_insensitive(flags == "i")
                .size_limit(512 * 1024)
                .build()
                .map(Rule::Pattern)
                .map_err(|error| format!("{name}第 {} 行的正则无效：{error}", index + 1))
        })
        .collect()
}

pub fn validate_rules(interests: &str, mutes: &str) -> Result<(), String> {
    parse_rules(interests, "关注词")?;
    parse_rules(mutes, "静音词")?;
    Ok(())
}

fn hits(rules: &[Rule], text: &str, lowercase: &str) -> usize {
    rules
        .iter()
        .filter(|rule| match rule {
            Rule::Text(word) => lowercase.contains(word),
            Rule::Pattern(regex) => regex.is_match(text),
        })
        .count()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeRequest {
    today: i64,
    last_7_days: i64,
    week: i64,
    month: i64,
    last_30_days: i64,
    boundaries: Vec<i64>,
    window: String,
    interests: String,
    mutes: String,
    #[serde(default)]
    require_cover: bool,
}

fn has_cover_url(url: Option<&str>) -> bool {
    url.and_then(|raw| url::Url::parse(raw.trim()).ok())
        .is_some_and(|url| matches!(url.scheme(), "https" | "http") && url.has_host())
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeCounts {
    today: i64,
    last_7_days: i64,
    week: i64,
    month: i64,
    last_30_days: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeBucket {
    start: i64,
    count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeItem {
    article: FeedArticle,
    score: f64,
    why: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeBand {
    category: String,
    layout: String,
    items: Vec<HomeItem>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedHome {
    counts: HomeCounts,
    trend: Vec<HomeBucket>,
    headline: Option<HomeItem>,
    archive_until: Option<i64>,
    bands: Vec<HomeBand>,
}

fn affinity(engaged: i64, total: i64) -> f64 {
    (((engaged as f64 + 2.0) / (total as f64 + 8.0)) - 0.25).clamp(-0.25, 0.75) / 0.75
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct RankRules {
    interests: String,
    mutes: String,
}

struct RankFeatures {
    age: i64,
    unread: bool,
    media: bool,
    pinned: bool,
    duplicate: bool,
    affinity: f64,
    interest: usize,
    muted: bool,
}

fn score(features: RankFeatures) -> f64 {
    let RankFeatures {
        age,
        unread,
        media,
        pinned,
        duplicate,
        affinity,
        interest,
        muted,
    } = features;
    0.5f64.powf(age as f64 / HALF_LIFE_SECONDS)
        + if unread { 0.35 } else { 0.0 }
        + if media { 0.08 } else { 0.0 }
        + if pinned { 0.9 } else { 0.0 }
        - if duplicate { 0.6 } else { 0.0 }
        + 0.5 * affinity
        + 1.2 * (interest as f64).ln_1p()
        - if muted { 4.0 } else { 0.0 }
}

pub fn configure_list_rank(
    conn: &Connection,
    rules: Option<&RankRules>,
    now: i64,
) -> Result<(), String> {
    let interests = parse_rules(rules.map_or("", |rules| rules.interests.as_str()), "关注词")?;
    let mutes = parse_rules(rules.map_or("", |rules| rules.mutes.as_str()), "静音词")?;
    conn.create_scalar_function(
        "seamind_feed_rank",
        9,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        move |context| {
            let (interest, muted) = if interests.is_empty() && mutes.is_empty() {
                (0, false)
            } else {
                let text = format!(
                    "{} {}",
                    context.get::<String>(7)?,
                    context.get::<String>(8)?
                );
                let lower = text.to_lowercase();
                (
                    hits(&interests, &text, &lower),
                    hits(&mutes, &text, &lower) > 0,
                )
            };
            Ok(score(RankFeatures {
                age: now.saturating_sub(context.get(0)?).max(0),
                unread: context.get(1)?,
                media: context.get(2)?,
                pinned: context.get(3)?,
                duplicate: context.get(4)?,
                affinity: affinity(context.get(5)?, context.get(6)?),
                interest,
                muted,
            }))
        },
    )
    .map_err(|error| error.to_string())
}

fn rank(
    article: FeedArticle,
    pinned: bool,
    duplicate: bool,
    affinity: f64,
    now: i64,
    interests: &[Rule],
    mutes: &[Rule],
) -> HomeItem {
    let text = format!("{} {}", article.title, article.summary);
    let lower = text.to_lowercase();
    let interest = hits(interests, &text, &lower);
    let muted = hits(mutes, &text, &lower) != 0;
    let age = now.saturating_sub(article.published_at).max(0);
    let unread = article.read_status == "unread";
    let media = article.audio_url.is_some() || article.image_url.is_some();
    let score = score(RankFeatures {
        age,
        unread,
        media,
        pinned,
        duplicate,
        affinity,
        interest,
        muted,
    });

    let age_reason = match age {
        0..=3599 => "一小时内发布".to_owned(),
        3600..=86399 => format!("{} 小时前发布", age / 3600),
        _ => format!("{} 天前发布", age / 86400),
    };
    let mut why = vec![age_reason];
    for (show, reason) in [
        (unread, "未读"),
        (pinned, "置顶源"),
        (affinity > 0.0, "常读来源"),
        (article.audio_url.is_some(), "播客节目"),
        (duplicate, "多源同时报道"),
        (muted, "命中静音词 · 已降权"),
    ] {
        if show {
            why.push(reason.to_owned());
        }
    }
    if interest > 0 {
        why.push(format!("命中 {interest} 个关注词"));
    }
    HomeItem {
        article,
        score,
        why,
    }
}

fn ranked_first(left: &HomeItem, right: &HomeItem) -> std::cmp::Ordering {
    right
        .score
        .total_cmp(&left.score)
        .then_with(|| right.article.published_at.cmp(&left.article.published_at))
        .then_with(|| left.article.id.cmp(&right.article.id))
}

fn query_home(
    conn: &Connection,
    request: HomeRequest,
    now: i64,
    interests: &[Rule],
    mutes: &[Rule],
) -> rusqlite::Result<FeedHome> {
    // The first of a 31-day month can precede the rolling 30-day window.
    let oldest = request.month.min(request.last_30_days);
    let calendar_start = match request.window.as_str() {
        "last7Days" => request.last_7_days,
        "week" => request.week,
        "month" => request.month,
        "last30Days" => request.last_30_days,
        _ => request.today,
    };
    let cover_clause = if request.require_cover {
        conn.create_scalar_function(
            "seamind_has_cover",
            1,
            FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
            |context| Ok(has_cover_url(context.get::<Option<String>>(0)?.as_deref())),
        )?;
        " AND seamind_has_cover(image_url)"
    } else {
        ""
    };
    let latest: Option<i64> = conn.query_row(
        &format!(
            "SELECT MAX(published_at) FROM feed_articles
             WHERE hidden = 0{cover_clause} AND published_at BETWEEN 1 AND ?1"
        ),
        [now],
        |row| row.get(0),
    )?;
    let archive_until = latest.filter(|&last| last < oldest);
    let end = archive_until.unwrap_or(now);
    let start = archive_until.map_or(calendar_start, |last| {
        (last - ARCHIVE_WINDOW_SECONDS + 1).max(1)
    });
    let mut counts = HomeCounts::default();
    let mut trend: Vec<HomeBucket> = request
        .boundaries
        .windows(2)
        .map(|pair| HomeBucket {
            start: pair[0],
            count: 0,
        })
        .collect();

    // Some publishers regenerate GUIDs on every refresh. Pick one actual row
    // before counting, ranking or applying the per-category limit. Keep distinct
    // updates to a shared URL. Linkless bulletins also need matching content
    // and publication time, so recurring announcements remain independent.
    let mut selected = Vec::new();
    let scan_start = if archive_until.is_some() {
        start
    } else {
        oldest
    };
    let mut scan = conn.prepare(&format!(
        "SELECT id, published_at FROM (
            SELECT id, published_at, ROW_NUMBER() OVER (
                PARTITION BY channel_id, trim(url), trim(title), trim(summary),
                    CASE WHEN trim(url) = '' THEN published_at END,
                    CASE WHEN trim(url) = '' OR trim(summary) = '' THEN content END,
                    CASE WHEN trim(url) = '' AND trim(summary) = '' AND content = '' THEN id END
                ORDER BY published_at DESC, starred DESC, (read_status = 'read') DESC,
                         (COALESCE(image_url, '') != '') DESC, created_at, id
            ) AS position
            FROM feed_articles
            WHERE hidden = 0{cover_clause} AND published_at BETWEEN ?1 AND ?2
        ) WHERE position = 1"
    ))?;
    let mut rows = scan.query(params![scan_start, end])?;
    while let Some(row) = rows.next()? {
        let ts: i64 = row.get(1)?;
        counts.today += i64::from(ts >= request.today);
        counts.last_7_days += i64::from(ts >= request.last_7_days);
        counts.week += i64::from(ts >= request.week);
        counts.month += i64::from(ts >= request.month);
        counts.last_30_days += i64::from(ts >= request.last_30_days);
        if ts >= request.boundaries[0] {
            let index = request.boundaries.partition_point(|&day| day <= ts) - 1;
            trend[index].count += 1;
        }
        if ts >= start {
            selected.push(row.get::<_, String>(0)?);
        }
    }
    if selected.is_empty() {
        return Ok(FeedHome {
            counts,
            trend,
            headline: None,
            archive_until,
            bands: Vec::new(),
        });
    }

    let mut source_query = conn.prepare(
        "SELECT channel_id, SUM(CASE WHEN engaged = 1 OR starred = 1 OR has_translation = 1 THEN 1 ELSE 0 END), COUNT(*)
         FROM feed_articles WHERE hidden = 0 GROUP BY channel_id",
    )?;
    let affinities = source_query
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, affinity(row.get(1)?, row.get(2)?)))
        })?
        .collect::<rusqlite::Result<HashMap<_, _>>>()?;

    // Pre-compute multi-source duplicate hashes once for the window (+ 7-day buffer)
    // instead of running a correlated EXISTS subquery for every candidate row.
    let dedupe_since = start.saturating_sub(ARCHIVE_WINDOW_SECONDS);
    let mut dedupe_query = conn.prepare(
        "SELECT dedupe_hash
         FROM feed_articles
         WHERE hidden = 0 AND dedupe_hash != '' AND published_at BETWEEN ?1 AND ?2
         GROUP BY dedupe_hash
         HAVING COUNT(DISTINCT channel_id) > 1",
    )?;
    let duplicate_hashes = dedupe_query
        .query_map(params![dedupe_since, end], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<HashSet<_>>>()?;

    // Fetch only the selected summaries. json_each avoids SQLite's bind limit
    // and keeps the exact same representatives as the counts and trend.
    let ids = serde_json::to_string(&selected)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    let mut candidates = conn.prepare(
        "SELECT a.id, a.channel_id, c.title, a.guid, a.title, a.author, a.url, '', a.summary,
                a.published_at, a.read_status, a.starred, a.reading_time_min, a.created_at,
                a.audio_url, a.audio_type, a.audio_duration, a.image_url, a.feed_content IS NOT NULL,
                c.category, COALESCE(cat.home_layout, 'auto'), c.pinned, a.dedupe_hash
         FROM json_each(?1) picked
         JOIN feed_articles a ON a.id = picked.value
         JOIN feed_channels c ON c.id = a.channel_id
         LEFT JOIN feed_categories cat ON cat.name = c.category
         WHERE a.hidden = 0",
    )?;
    let mut bands = BTreeMap::<String, HomeBand>::new();
    let mut headline = None;
    for candidate in candidates.query_map([ids], |row| {
        Ok((
            map_row_to_article(row)?,
            row.get::<_, String>(19)?,
            row.get::<_, String>(20)?,
            row.get::<_, bool>(21)?,
            row.get::<_, String>(22)?,
        ))
    })? {
        let (article, category, layout, pinned, dedupe_hash) = candidate?;
        let duplicate = !dedupe_hash.is_empty() && duplicate_hashes.contains(&dedupe_hash);
        let source_affinity = affinities
            .get(&article.channel_id)
            .copied()
            .unwrap_or_default();
        let item = rank(
            article,
            pinned,
            duplicate,
            source_affinity,
            now,
            interests,
            mutes,
        );
        if item.article.published_at >= request.today
            && headline
                .as_ref()
                .is_none_or(|previous| ranked_first(&item, previous).is_lt())
        {
            headline = Some(item.clone());
        }
        let band = bands.entry(category.clone()).or_insert_with(|| HomeBand {
            category,
            layout,
            items: Vec::new(),
        });
        let index = band
            .items
            .partition_point(|other| ranked_first(other, &item).is_le());
        if index < ARTICLES_PER_BAND {
            band.items.insert(index, item);
            band.items.truncate(ARTICLES_PER_BAND);
        }
    }
    let mut bands: Vec<_> = bands.into_values().collect();
    bands.sort_by(|left, right| ranked_first(&left.items[0], &right.items[0]));
    Ok(FeedHome {
        counts,
        trend,
        headline,
        archive_until,
        bands,
    })
}

pub fn build(conn: &Connection, request: HomeRequest, now: i64) -> Result<FeedHome, String> {
    if !["today", "last7Days", "week", "month", "last30Days"].contains(&request.window.as_str())
        || request.boundaries.len() != 15
        || request
            .boundaries
            .windows(2)
            .any(|day| !(82_800..=90_000).contains(&day[1].saturating_sub(day[0])))
        || request.boundaries[13] != request.today
        || !(request.today..request.boundaries[14]).contains(&now)
        || request.last_7_days != request.boundaries[7]
        || !(request.last_7_days..=request.today).contains(&request.week)
        || !(29 * 82_800..=29 * 90_000)
            .contains(&request.today.saturating_sub(request.last_30_days))
        || !(now.saturating_sub(32 * 90_000)..=request.today).contains(&request.month)
    {
        return Err("简报日期范围无效，请重新载入".into());
    }
    let interests = parse_rules(&request.interests, "关注词")?;
    let mutes = parse_rules(&request.mutes, "静音词")?;
    // Keep counts and cards on one snapshot while the sync writer is active.
    let tx = conn
        .unchecked_transaction()
        .map_err(|error| error.to_string())?;
    let home =
        query_home(&tx, request, now, &interests, &mutes).map_err(|error| error.to_string())?;
    tx.commit().map_err(|error| error.to_string())?;
    Ok(home)
}

pub fn set_layout(conn: &Connection, name: &str, layout: &str, now: i64) -> Result<(), String> {
    if !LAYOUTS.contains(&layout) {
        return Err("无效的简报版式".into());
    }
    create_category(conn, name, now)?;
    conn.execute(
        "UPDATE feed_categories SET home_layout = ?1 WHERE name = ?2",
        params![layout, name.trim()],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_rules_match_unicode_and_validate_rust_regex() {
        let rules = parse_rules(" 大模型\n/rss\\d+/i", "关注词").unwrap();
        assert_eq!(hits(&rules, "大模型 RSS42", "大模型 rss42"), 2);
        assert!(validate_rules("/(?=unsupported)/", "")
            .unwrap_err()
            .contains("第 1 行"));
        assert!(validate_rules("", "/unfinished").is_err());
    }

    #[test]
    fn affinity_uses_a_bayesian_prior() {
        assert_eq!(affinity(0, 0), 0.0);
        assert_eq!(affinity(2, 8), 0.0);
        assert!(affinity(1, 1) > affinity(0, 1));
        assert!(affinity(20, 20) > affinity(1, 1));
    }

    #[test]
    fn brief_and_paginated_list_use_same_rank_and_local_day_boundaries() {
        let conn = Connection::open_in_memory().unwrap();
        crate::feed_store::init_schema_in_memory(&conn).unwrap();
        let today = 1_800_000_000;
        let now = today + 600;
        create_category(&conn, "技术", today).unwrap();
        set_layout(&conn, "技术", "magazine", now).unwrap();
        conn.execute_batch(
            "INSERT INTO feed_channels (id,url,title,category,created_at,updated_at,pinned) VALUES
              ('one','https://one.example/feed','一','技术',0,0,1),
              ('two','https://two.example/feed','二','技术',0,0,0);",
        )
        .unwrap();
        for (id, source, title, published, hidden, hash) in [
            ("a", "one", "大模型训练", today + 30, 0, "a"),
            ("b", "one", "大模型广告", today + 45, 0, "b"),
            ("c", "two", "大模型训练", today + 20, 0, "a"),
            ("d", "two", "昨天", today - 60, 0, "d"),
            ("e", "one", "隐藏", today + 60, 1, "e"),
            ("f", "one", "未来", today + 900, 0, "f"),
        ] {
            conn.execute("INSERT INTO feed_articles (id,channel_id,guid,title,url,content,published_at,created_at,hidden,dedupe_hash)
                VALUES (?1,?2,?1,?3,'https://example.com','<p>body</p>',?4,?4,?5,?6)",
                params![id, source, title, published, hidden, hash]).unwrap();
        }
        let response = build(
            &conn,
            HomeRequest {
                today,
                last_7_days: today - 6 * 86_400,
                last_30_days: today - 29 * 86_400,
                week: today - 86_400,
                month: today - 86_400 * 10,
                boundaries: (-13..=1).map(|day| today + day * 86_400).collect(),
                window: "week".into(),
                interests: "大模型".into(),
                mutes: "广告".into(),
                require_cover: false,
            },
            now,
        )
        .unwrap();
        assert_eq!(response.counts.today, 3);
        assert_eq!(response.archive_until, None);
        assert_eq!(response.counts.week, 4);
        assert_eq!(response.trend[12].count, 1);
        assert_eq!(response.trend[13].count, 3);
        let headline = response.headline.unwrap();
        assert_eq!(headline.article.id, "a");
        assert!(headline.why.iter().any(|line| line == "多源同时报道"));
        assert_eq!(response.bands[0].layout, "magazine");
        let items = &response.bands[0].items;
        assert_eq!(items.last().unwrap().article.id, "b");
        assert!(items.iter().all(|item| item.article.content.is_empty()));
        let later = today + 40 * 86_400;
        let archive = build(
            &conn,
            HomeRequest {
                today: later,
                last_7_days: later - 6 * 86_400,
                last_30_days: later - 29 * 86_400,
                week: later - 86_400,
                month: later - 8 * 86_400,
                boundaries: (-13..=1).map(|day| later + day * 86_400).collect(),
                window: "today".into(),
                interests: "大模型".into(),
                mutes: "广告".into(),
                require_cover: false,
            },
            later + 600,
        )
        .unwrap();
        assert_eq!(
            (
                archive.counts.today,
                archive.counts.week,
                archive.counts.month
            ),
            (0, 0, 0)
        );
        assert!(archive.headline.is_none());
        assert!(archive.trend.iter().all(|day| day.count == 0));
        assert_eq!(archive.archive_until, Some(today + 900));
        assert_eq!(archive.bands[0].items[0].article.id, "a");
        let rows = crate::feed_store::list_articles(
            &conn,
            &crate::feed_store::ArticleFilter {
                sort_order: Some("smart".into()),
                rank_at: Some(now),
                limit: Some(1),
                offset: Some(1),
                search: Some("大模型".into()),
                rank_rules: Some(RankRules {
                    interests: "大模型".into(),
                    mutes: "广告".into(),
                }),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(rows[0].id, "c");
        crate::feed_store::rename_category(&conn, "技术", "研究", now).unwrap();
        let layout: String = conn
            .query_row(
                "SELECT home_layout FROM feed_categories WHERE name = '研究'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let migrated: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM feed_channels WHERE category = '研究'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!((layout.as_str(), migrated), ("magazine", 2));
    }

    #[test]
    fn require_cover_and_single_query_trend_match_and_rank_priorities() {
        let conn = Connection::open_in_memory().unwrap();
        crate::feed_store::init_schema_in_memory(&conn).unwrap();
        let today = 1_800_000_000;
        let now = today + 600;
        conn.execute_batch(
            "INSERT INTO feed_channels (id,url,title,category,created_at,updated_at,pinned,sync_status,last_sync_at) VALUES
              ('pinned-ch','https://p.example/feed','Pinned','技术',0,0,1,'idle',100),
              ('cover-ch','https://c.example/feed','Cover','技术',0,0,0,'idle',200),
              ('text-ch','https://t.example/feed','Text','技术',0,0,0,'idle',50),
              ('pod-ch','https://pod.example/feed','Podcast','播客',0,0,0,'idle',10);",
        )
        .unwrap();
        for (id, ch, title, published, img, audio, hash) in [
            ("c1", "cover-ch", "有图今日1", today + 30, Some("https://img.example/1.jpg"), None, "dup"),
            ("c2", "pinned-ch", "有图今日2", today + 20, Some("http://img.example/2.png"), None, "dup"),
            ("c3", "cover-ch", "有图昨日", today - 120, Some("https://img.example/3.webp"), None, "u3"),
            ("n1", "text-ch", "无图今日", today + 40, None, None, "u4"),
            ("n2", "text-ch", "空图今日", today + 50, Some(""), None, "u5"),
            ("n3", "text-ch", "非法协议", today + 60, Some("javascript:alert(1)"), None, "u6"),
            ("p1", "pod-ch", "播客音频", today + 70, Some("https://img.example/pod.jpg"), Some("https://pod.example/1.mp3"), "u7"),
        ] {
            conn.execute(
                "INSERT INTO feed_articles (id,channel_id,guid,title,url,content,published_at,created_at,hidden,image_url,audio_url,dedupe_hash)
                 VALUES (?1,?2,?1,?3,'https://example.com','<p>x</p>',?4,?4,0,?5,?6,?7)",
                params![id, ch, title, published, img, audio, hash],
            )
            .unwrap();
        }

        let response = build(
            &conn,
            HomeRequest {
                today,
                last_7_days: today - 6 * 86_400,
                last_30_days: today - 29 * 86_400,
                week: today - 86_400,
                month: today - 86_400 * 10,
                boundaries: (-13..=1).map(|day| today + day * 86_400).collect(),
                window: "week".into(),
                interests: String::new(),
                mutes: String::new(),
                require_cover: true,
            },
            now,
        )
        .unwrap();

        assert_eq!(response.counts.today, 3);
        assert_eq!(response.counts.week, 4);
        assert_eq!(response.trend[12].count, 1);
        assert_eq!(response.trend[13].count, 3);
        let all_ids: Vec<&str> = response
            .bands
            .iter()
            .flat_map(|band| band.items.iter().map(|item| item.article.id.as_str()))
            .collect();
        assert_eq!(all_ids.len(), 4);
        assert!(!all_ids.contains(&"n1"));
        assert!(!all_ids.contains(&"n2"));
        assert!(!all_ids.contains(&"n3"));
        let dup_item = response
            .bands
            .iter()
            .flat_map(|b| b.items.iter())
            .find(|item| item.article.id == "c1")
            .unwrap();
        assert!(dup_item.why.iter().any(|w| w == "多源同时报道"));

        let priorities = crate::feed_store::list_refresh_priorities(&conn).unwrap();
        let mut ids = vec![
            "pod-ch".to_string(),
            "text-ch".to_string(),
            "cover-ch".to_string(),
            "pinned-ch".to_string(),
        ];
        ids.sort_by_key(|id| {
            priorities
                .get(id)
                .map(|m| m.priority_key())
                .unwrap_or((9, 1, i64::MAX))
        });
        assert_eq!(ids, vec!["pinned-ch", "cover-ch", "text-ch", "pod-ch"]);
    }

    #[test]
    fn rolling_windows_include_last_week_and_count_each_publication_once() {
        let conn = Connection::open_in_memory().unwrap();
        crate::feed_store::init_schema_in_memory(&conn).unwrap();
        conn.execute_batch(
            "INSERT INTO feed_channels(id,url,title,created_at,updated_at) VALUES
             ('a','https://a.example/rss','A',0,0),('b','https://b.example/rss','B',0,0);",
        )
        .unwrap();
        let today = 1_800_000_000i64;
        let day = 86_400;
        for (id, channel, age, summary, cover) in [
            ("no-image", "a", 0, "今天", None),
            ("one", "a", 2, "同一份报告", Some("https://img.example/1")),
            ("copy", "a", 2, "同一份报告", None),
            ("revision", "a", 2, "修订数据", None),
            ("other", "b", 2, "同一份报告", None),
            ("start-7", "a", 6, "第七天", None),
            ("prior", "a", 7, "第八天", Some("https://%")),
            ("start-30", "a", 29, "第三十天", None),
            ("prior-30", "a", 30, "第三十一天", None),
        ] {
            conn.execute(
                "INSERT INTO feed_articles(id,channel_id,guid,title,url,summary,published_at,created_at,image_url)
                 VALUES (?1,?2,?1,'数据报告','https://example.com/report',?3,?4,?4,?5)",
                params![id, channel, summary, today - age * day, cover],
            ).unwrap();
        }
        let query = |window: &str, cover: bool, month: i64| {
            let request = serde_json::from_value(serde_json::json!({
                "window": window, "today": today, "week": today, "month": month,
                "last7Days": today - 6 * day, "last30Days": today - 29 * day,
                "boundaries": (-13..=1).map(|i| today + i * day).collect::<Vec<_>>(),
                "interests": "", "mutes": "", "requireCover": cover,
            }))
            .unwrap();
            build(&conn, request, today + 600).unwrap()
        };
        let recent = query("last7Days", false, today);
        assert_eq!(
            serde_json::to_value(&recent.counts).unwrap(),
            serde_json::json!({
                "today": 1, "last7Days": 5, "week": 1, "month": 1, "last30Days": 7,
            })
        );
        assert_eq!(recent.trend[11].count, 3);
        let ids: HashSet<_> = recent.bands[0]
            .items
            .iter()
            .map(|i| i.article.id.as_str())
            .collect();
        assert_eq!(
            ids,
            HashSet::from(["no-image", "one", "revision", "other", "start-7"])
        );
        assert_eq!(query("week", false, today).bands[0].items.len(), 1);
        let only_images = query("today", true, today);
        assert_eq!(only_images.counts.today, 0);
        assert_eq!(only_images.counts.last_7_days, 1);
        assert_eq!(only_images.counts.last_30_days, 1);
        assert!(only_images.bands.is_empty());
        assert!(only_images.archive_until.is_none());
        let rolling = query("last30Days", false, today - 30 * day);
        assert_eq!(rolling.bands[0].items.len(), 7);
        assert_eq!(rolling.counts.month, 8);
        assert_eq!(
            query("month", false, today - 30 * day).bands[0].items.len(),
            8
        );
    }

    #[test]
    fn repeated_linkless_bulletins_do_not_fill_the_band_or_inflate_the_trend() {
        let conn = Connection::open_in_memory().unwrap();
        crate::feed_store::init_schema_in_memory(&conn).unwrap();
        conn.execute_batch(
            "INSERT INTO feed_channels(id,url,title,created_at,updated_at)
             VALUES ('debt','https://example.com/rss','TreasuryDirect',0,0);",
        )
        .unwrap();
        let today = 1_800_000_000i64;
        for n in 0..32 {
            conn.execute(
                "INSERT INTO feed_articles(id,channel_id,guid,title,url,summary,content,published_at,created_at,starred)
                 VALUES (?1,'debt',?1,'Daily report','','Balance',?2,?3,?4,?5)",
                params![n.to_string(), if n == 30 { "updated" } else { "original" },
                        today - if n == 31 { 86_400 } else { 0 }, today + n, n == 2],
            ).unwrap();
        }
        let response = build(
            &conn,
            HomeRequest {
                today,
                last_7_days: today - 6 * 86_400,
                last_30_days: today - 29 * 86_400,
                week: today,
                month: today - 20 * 86_400,
                boundaries: (-13..=1).map(|day| today + day * 86_400).collect(),
                window: "last7Days".into(),
                interests: String::new(),
                mutes: String::new(),
                require_cover: false,
            },
            today + 600,
        )
        .unwrap();
        assert_eq!(response.counts.today, 2);
        assert_eq!(response.counts.last_7_days, 3);
        assert_eq!(response.trend[12].count, 1);
        assert_eq!(response.trend[13].count, 2);
        assert_eq!(response.bands[0].items.len(), 3);
        assert!(response.bands[0]
            .items
            .iter()
            .any(|item| item.article.id == "2"));
    }

    #[test]
    fn readonly_connection_reads_concurrently_with_wal_writer() {
        let mut path = std::env::temp_dir();
        path.push(format!("seamind_feed_wal_test_{}.sqlite3", uuid::Uuid::new_v4()));
        let writer = crate::feed_store::open(&path).unwrap();
        let reader = crate::feed_store::open_readonly(&path).unwrap();
        let today = 1_800_000_000;
        let now = today + 600;

        writer.execute_batch("BEGIN IMMEDIATE").unwrap();
        let res = build(
            &reader,
            HomeRequest {
                today,
                last_7_days: today - 6 * 86_400,
                last_30_days: today - 29 * 86_400,
                week: today - 86_400,
                month: today - 86_400 * 10,
                boundaries: (-13..=1).map(|day| today + day * 86_400).collect(),
                window: "today".into(),
                interests: String::new(),
                mutes: String::new(),
                require_cover: true,
            },
            now,
        );
        writer.execute_batch("ROLLBACK").unwrap();
        drop(reader);
        drop(writer);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(path.with_extension("sqlite3-wal"));
        let _ = std::fs::remove_file(path.with_extension("sqlite3-shm"));
        assert!(res.is_ok());
    }
}

use crate::feed_store::{create_category, map_row_to_article, FeedArticle};
use regex::{Regex, RegexBuilder};
use rusqlite::functions::FunctionFlags;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

const HALF_LIFE_SECONDS: f64 = 64_800.0;
const ARTICLES_PER_BAND: usize = 12;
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
    week: i64,
    month: i64,
    boundaries: Vec<i64>,
    window: String,
    interests: String,
    mutes: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeCounts {
    today: i64,
    week: i64,
    month: i64,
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
    let oldest = request.today.min(request.week).min(request.month);
    let counts = conn.query_row(
        "SELECT COUNT(*) FILTER (WHERE published_at >= ?1),
                COUNT(*) FILTER (WHERE published_at >= ?2),
                COUNT(*) FILTER (WHERE published_at >= ?3)
         FROM feed_articles WHERE hidden = 0 AND published_at BETWEEN ?4 AND ?5",
        params![request.today, request.week, request.month, oldest, now],
        |row| {
            Ok(HomeCounts {
                today: row.get(0)?,
                week: row.get(1)?,
                month: row.get(2)?,
            })
        },
    )?;
    let mut trend_query = conn.prepare(
        "SELECT COUNT(*) FROM feed_articles
         WHERE hidden = 0 AND published_at >= ?1 AND published_at < ?2",
    )?;
    let trend = request
        .boundaries
        .windows(2)
        .map(|pair| {
            let count =
                trend_query.query_row(params![pair[0], pair[1].min(now + 1)], |row| row.get(0))?;
            Ok(HomeBucket {
                start: pair[0],
                count,
            })
        })
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut source_query = conn.prepare(
        "SELECT channel_id, SUM(CASE WHEN engaged = 1 OR starred = 1 OR has_translation = 1 THEN 1 ELSE 0 END), COUNT(*)
         FROM feed_articles WHERE hidden = 0 GROUP BY channel_id",
    )?;
    let affinities = source_query
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, affinity(row.get(1)?, row.get(2)?)))
        })?
        .collect::<rusqlite::Result<HashMap<_, _>>>()?;

    let calendar_start = match request.window.as_str() {
        "week" => request.week,
        "month" => request.month,
        _ => request.today,
    };
    // Keep calendar counts and the headline tied to today. If all calendar
    // ranges are empty, show a dated fallback drawn from the local archive.
    let archive_until = if counts.today == 0 && counts.week == 0 && counts.month == 0 {
        conn.query_row(
            "SELECT MAX(published_at) FROM feed_articles
             WHERE hidden = 0 AND published_at > 0 AND published_at <= ?1",
            [now],
            |row| row.get::<_, Option<i64>>(0),
        )?
    } else {
        None
    };
    let start = archive_until.map_or(calendar_start, |last| {
        (last - ARCHIVE_WINDOW_SECONDS + 1).max(1)
    });
    let end = archive_until.unwrap_or(now);
    // Stream summaries within the selected publication window and retain only
    // the highest-ranked results. Older pinned or relevant articles can still win.
    let mut candidates = conn.prepare(
        "SELECT a.id, a.channel_id, c.title, a.guid, a.title, a.author, a.url, '', a.summary,
                a.published_at, a.read_status, a.starred, a.reading_time_min, a.created_at,
                a.audio_url, a.audio_type, a.audio_duration, a.image_url, a.feed_content IS NOT NULL,
                c.category, COALESCE(cat.home_layout, 'auto'), c.pinned,
                a.dedupe_hash != '' AND EXISTS (
                  SELECT 1 FROM feed_articles d
                  WHERE d.dedupe_hash = a.dedupe_hash AND d.channel_id != a.channel_id AND d.hidden = 0
                )
         FROM feed_articles a
         JOIN feed_channels c ON c.id = a.channel_id
         LEFT JOIN feed_categories cat ON cat.name = c.category
         WHERE a.hidden = 0 AND a.published_at BETWEEN ?1 AND ?2",
    )?;
    let mut bands = BTreeMap::<String, HomeBand>::new();
    let mut headline = None;
    for candidate in candidates.query_map(params![start.min(request.today), end], |row| {
        Ok((
            map_row_to_article(row)?,
            row.get::<_, String>(19)?,
            row.get::<_, String>(20)?,
            row.get::<_, bool>(21)?,
            row.get::<_, bool>(22)?,
        ))
    })? {
        let (article, category, layout, pinned, duplicate) = candidate?;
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
        if item.article.published_at >= start {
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
    if !["today", "week", "month"].contains(&request.window.as_str())
        || request.boundaries.len() != 15
        || request
            .boundaries
            .windows(2)
            .any(|day| !(82_800..=90_000).contains(&day[1].saturating_sub(day[0])))
        || request.boundaries[13] != request.today
        || !(request.today..request.boundaries[14]).contains(&now)
        || !(now.saturating_sub(7 * 90_000)..=request.today).contains(&request.week)
        || !(now.saturating_sub(32 * 90_000)..=request.today).contains(&request.month)
    {
        return Err("简报日期范围无效，请重新载入".into());
    }
    let interests = parse_rules(&request.interests, "关注词")?;
    let mutes = parse_rules(&request.mutes, "静音词")?;
    query_home(conn, request, now, &interests, &mutes).map_err(|error| error.to_string())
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
                week: today - 86_400,
                month: today - 86_400 * 10,
                boundaries: (-13..=1).map(|day| today + day * 86_400).collect(),
                window: "week".into(),
                interests: "大模型".into(),
                mutes: "广告".into(),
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
                week: later - 86_400,
                month: later - 8 * 86_400,
                boundaries: (-13..=1).map(|day| later + day * 86_400).collect(),
                window: "today".into(),
                interests: "大模型".into(),
                mutes: "广告".into(),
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
}

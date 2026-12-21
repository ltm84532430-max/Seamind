use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

pub const SCHEMA_VERSION: i64 = 2;

pub const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS feed_channels (
    id TEXT PRIMARY KEY NOT NULL,
    url TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    description TEXT,
    site_url TEXT,
    category TEXT NOT NULL DEFAULT '默认分类',
    icon TEXT,
    sync_status TEXT NOT NULL DEFAULT 'idle',
    error_message TEXT,
    last_sync_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    etag TEXT,
    last_modified TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    pinned_at INTEGER,
    keep_limit INTEGER NOT NULL DEFAULT 0,
    pruned_before INTEGER,
    always_load_full INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_feed_channels_url ON feed_channels(url);
CREATE INDEX IF NOT EXISTS idx_feed_channels_category ON feed_channels(category);

CREATE TABLE IF NOT EXISTS feed_categories (
    name TEXT PRIMARY KEY COLLATE NOCASE NOT NULL,
    color TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    home_layout TEXT
);

CREATE TABLE IF NOT EXISTS feed_seed_state (
    key TEXT PRIMARY KEY NOT NULL,
    applied_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS feed_articles (
    id TEXT PRIMARY KEY NOT NULL,
    channel_id TEXT NOT NULL,
    guid TEXT NOT NULL,
    title TEXT NOT NULL,
    author TEXT,
    url TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    published_at INTEGER NOT NULL DEFAULT 0,
    read_status TEXT NOT NULL DEFAULT 'unread',
    starred INTEGER NOT NULL DEFAULT 0,
    reading_time_min INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    audio_url TEXT,
    audio_type TEXT,
    audio_duration INTEGER,
    image_url TEXT,
    dedupe_hash TEXT NOT NULL DEFAULT '',
    feed_content TEXT,
    hidden INTEGER NOT NULL DEFAULT 0,
    engaged INTEGER NOT NULL DEFAULT 0,
    has_translation INTEGER NOT NULL DEFAULT 0,
    plain_text TEXT NOT NULL DEFAULT '',
    FOREIGN KEY(channel_id) REFERENCES feed_channels(id) ON DELETE CASCADE,
    UNIQUE(channel_id, guid)
);

CREATE INDEX IF NOT EXISTS idx_feed_articles_channel_id ON feed_articles(channel_id);
CREATE INDEX IF NOT EXISTS idx_feed_articles_published_at ON feed_articles(published_at DESC);
CREATE INDEX IF NOT EXISTS idx_feed_articles_read_status ON feed_articles(read_status);
CREATE INDEX IF NOT EXISTS idx_feed_articles_starred ON feed_articles(starred);
";

const FTS_AND_V2_INDEXES_SQL: &str = "
CREATE INDEX IF NOT EXISTS idx_feed_articles_channel_state
    ON feed_articles(channel_id, read_status, hidden);
CREATE INDEX IF NOT EXISTS idx_feed_articles_pub_read
    ON feed_articles(published_at DESC, read_status);
CREATE INDEX IF NOT EXISTS idx_feed_articles_hidden_pub
    ON feed_articles(hidden, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_feed_articles_dedupe
    ON feed_articles(dedupe_hash);
CREATE INDEX IF NOT EXISTS idx_feed_articles_starred_only
    ON feed_articles(starred) WHERE starred = 1;

CREATE VIRTUAL TABLE IF NOT EXISTS feed_articles_fts USING fts5(
    title,
    author,
    summary,
    plain_text,
    content='feed_articles',
    content_rowid='rowid',
    tokenize='trigram'
);
";

const FTS_TRIGGERS_SQL: &str = "
CREATE TRIGGER IF NOT EXISTS feed_articles_ai AFTER INSERT ON feed_articles BEGIN
    INSERT INTO feed_articles_fts(rowid, title, author, summary, plain_text)
    VALUES (new.rowid, new.title, COALESCE(new.author, ''), new.summary, new.plain_text);
END;

CREATE TRIGGER IF NOT EXISTS feed_articles_ad AFTER DELETE ON feed_articles BEGIN
    INSERT INTO feed_articles_fts(feed_articles_fts, rowid, title, author, summary, plain_text)
    VALUES ('delete', old.rowid, old.title, COALESCE(old.author, ''), old.summary, old.plain_text);
END;

CREATE TRIGGER IF NOT EXISTS feed_articles_au
AFTER UPDATE OF title, author, summary, plain_text ON feed_articles BEGIN
    INSERT INTO feed_articles_fts(feed_articles_fts, rowid, title, author, summary, plain_text)
    VALUES ('delete', old.rowid, old.title, COALESCE(old.author, ''), old.summary, old.plain_text);
    INSERT INTO feed_articles_fts(rowid, title, author, summary, plain_text)
    VALUES (new.rowid, new.title, COALESCE(new.author, ''), new.summary, new.plain_text);
END;
";

pub fn strip_html_to_plain(input: &str) -> String {
    if input.is_empty() {
        return String::new();
    }
    let mut out = String::with_capacity(input.len());
    let mut inside_tag = false;
    for ch in input.chars() {
        if ch == '<' {
            inside_tag = true;
            if !out.ends_with(' ') && !out.ends_with('\n') {
                out.push(' ');
            }
        } else if ch == '>' {
            inside_tag = false;
        } else if !inside_tag {
            out.push(ch);
        }
    }
    let decoded = out
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&rsquo;", "'")
        .replace("&lsquo;", "'")
        .replace("&rdquo;", "\"")
        .replace("&ldquo;", "\"")
        .replace("&hellip;", "...")
        .replace("&mdash;", "—")
        .replace("&ndash;", "–")
        .replace("&#8217;", "'")
        .replace("&#8216;", "'")
        .replace("&#8220;", "\"")
        .replace("&#8221;", "\"")
        .replace("&#8230;", "...")
        .replace("&#8212;", "—")
        .replace("&#8211;", "–");

    let mut normalized = String::with_capacity(decoded.len());
    let mut prev_ws = false;
    for ch in decoded.chars() {
        if ch.is_whitespace() {
            if !prev_ws {
                normalized.push(' ');
                prev_ws = true;
            }
        } else {
            normalized.push(ch);
            prev_ws = false;
        }
    }
    normalized.trim().to_string()
}

pub fn normalise_link(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let Ok(mut parsed) = url::Url::parse(trimmed) else {
        return trimmed.trim_end_matches('/').to_ascii_lowercase();
    };
    let kept_pairs: Vec<(String, String)> = parsed
        .query_pairs()
        .filter(|(k, _)| {
            let lower = k.to_ascii_lowercase();
            !(lower.starts_with("utm_")
                || matches!(
                    lower.as_str(),
                    "fbclid" | "gclid" | "mc_eid" | "mc_cid" | "spm" | "ref" | "from"
                ))
        })
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    if kept_pairs.is_empty() {
        parsed.set_query(None);
    } else {
        let mut serializer = parsed.query_pairs_mut();
        serializer.clear();
        for (k, v) in kept_pairs {
            serializer.append_pair(&k, &v);
        }
    }
    parsed.set_fragment(None);
    parsed
        .as_str()
        .trim_end_matches('/')
        .to_ascii_lowercase()
}

pub fn compute_dedupe_hash(url: &str, title: &str) -> String {
    let norm_link = normalise_link(url);
    let norm_title = title.trim().to_lowercase();
    let mut hasher = Sha256::new();
    hasher.update(norm_link.as_bytes());
    hasher.update([0u8]);
    hasher.update(norm_title.as_bytes());
    hasher.update([0u8]);
    let digest = format!("{:x}", hasher.finalize());
    digest.chars().take(32).collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedChannel {
    pub id: String,
    pub url: String,
    pub title: String,
    pub description: Option<String>,
    pub site_url: Option<String>,
    pub category: String,
    pub icon: Option<String>,
    pub sync_status: String, // "idle", "syncing", "error"
    pub error_message: Option<String>,
    pub last_sync_at: i64,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default)]
    pub etag: Option<String>,
    #[serde(default)]
    pub last_modified: Option<String>,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub pinned_at: Option<i64>,
    #[serde(default)]
    pub keep_limit: i64,
    #[serde(default)]
    pub pruned_before: Option<i64>,
    #[serde(default)]
    pub always_load_full: bool,
    #[serde(default)]
    pub sort_order: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedChannelWithStats {
    #[serde(flatten)]
    pub channel: FeedChannel,
    pub unread_count: usize,
    pub total_count: usize,
    pub audio_count: usize,
    #[serde(default)]
    pub audio_unread_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelInput {
    pub id: Option<String>,
    pub url: String,
    pub title: String,
    pub description: Option<String>,
    pub site_url: Option<String>,
    pub category: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedArticle {
    pub id: String,
    pub channel_id: String,
    pub channel_title: String,
    pub guid: String,
    pub title: String,
    pub author: Option<String>,
    pub url: String,
    pub content: String,
    pub summary: String,
    pub published_at: i64,
    pub read_status: String, // "unread", "read"
    pub starred: bool,
    pub reading_time_min: i64,
    pub created_at: i64,
    pub audio_url: Option<String>,
    pub audio_type: Option<String>,
    pub audio_duration: Option<i64>,
    pub image_url: Option<String>,
    #[serde(default)]
    pub has_full_content: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedStorageStats {
    pub db_bytes: u64,
    pub wal_bytes: u64,
    pub reclaimable_bytes: u64,
    pub total_articles: usize,
    pub full_text_count: usize,
    pub full_text_bytes: u64,
    pub audio_cache_bytes: u64,
    pub translation_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleInput {
    pub guid: String,
    pub title: String,
    pub author: Option<String>,
    pub url: String,
    pub content: String,
    pub summary: String,
    pub published_at: i64,
    #[serde(default)]
    pub has_explicit_published_at: bool,
    pub reading_time_min: i64,
    pub audio_url: Option<String>,
    pub audio_type: Option<String>,
    pub audio_duration: Option<i64>,
    pub image_url: Option<String>,
    #[serde(default)]
    pub dedupe_hash: String,
    #[serde(default)]
    pub plain_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ArticleFilter {
    pub channel_id: Option<String>,
    pub category: Option<String>,
    pub read_status: Option<String>, // "all", "unread", "read"
    pub starred: Option<bool>,
    pub search: Option<String>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
    pub has_audio: Option<bool>,
    pub include_content: Option<bool>,
    pub dedupe: Option<bool>,
    pub sort_order: Option<String>, // "newest" | "oldest" | "smart"
    pub rank_rules: Option<crate::feed_home::RankRules>,
    pub rank_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryStats {
    pub name: String,
    pub color: String,
    pub unread_count: usize,
    pub channel_count: usize,
    pub audio_count: usize,
    #[serde(default)]
    pub audio_unread_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedOverview {
    pub total_unread: usize,
    pub total_articles: usize,
    pub total_starred: usize,
    pub total_audios: usize,
    #[serde(default)]
    pub total_audio_unread: usize,
    #[serde(default)]
    pub total_audio_starred: usize,
    pub channels: Vec<FeedChannelWithStats>,
    pub categories: Vec<CategoryStats>,
}

fn ensure_column(
    conn: &Connection,
    table: &str,
    column: &str,
    definition: &str,
) -> Result<(), String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({table})"))
        .map_err(|e| format!("Cannot inspect feed schema: {e}"))?;
    let columns = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| format!("Cannot inspect feed schema: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Cannot inspect feed schema: {e}"))?;
    if !columns.iter().any(|name| name == column) {
        conn.execute_batch(&format!(
            "ALTER TABLE {table} ADD COLUMN {column} {definition}"
        ))
        .map_err(|e| format!("Cannot upgrade feed schema: {e}"))?;
    }
    Ok(())
}

fn migrate_to_v2(conn: &Connection) -> Result<(), String> {
    ensure_column(conn, "feed_channels", "etag", "TEXT")?;
    ensure_column(conn, "feed_channels", "last_modified", "TEXT")?;
    ensure_column(conn, "feed_channels", "pinned", "INTEGER NOT NULL DEFAULT 0")?;
    ensure_column(conn, "feed_channels", "pinned_at", "INTEGER")?;
    ensure_column(
        conn,
        "feed_channels",
        "keep_limit",
        "INTEGER NOT NULL DEFAULT 0",
    )?;
    ensure_column(conn, "feed_channels", "pruned_before", "INTEGER")?;
    ensure_column(
        conn,
        "feed_channels",
        "always_load_full",
        "INTEGER NOT NULL DEFAULT 0",
    )?;
    ensure_column(
        conn,
        "feed_channels",
        "sort_order",
        "INTEGER NOT NULL DEFAULT 0",
    )?;

    ensure_column(conn, "feed_categories", "home_layout", "TEXT")?;

    ensure_column(
        conn,
        "feed_articles",
        "dedupe_hash",
        "TEXT NOT NULL DEFAULT ''",
    )?;
    ensure_column(conn, "feed_articles", "feed_content", "TEXT")?;
    ensure_column(conn, "feed_articles", "hidden", "INTEGER NOT NULL DEFAULT 0")?;
    ensure_column(conn, "feed_articles", "engaged", "INTEGER NOT NULL DEFAULT 0")?;
    ensure_column(
        conn,
        "feed_articles",
        "has_translation",
        "INTEGER NOT NULL DEFAULT 0",
    )?;
    ensure_column(
        conn,
        "feed_articles",
        "plain_text",
        "TEXT NOT NULL DEFAULT ''",
    )?;

    // External-content FTS5 can only delete terms that were indexed first.
    // A legacy database already has articles, but its search index is empty.
    // Keep synchronization disabled until the history has been backfilled.
    conn.execute_batch(
        "DROP TRIGGER IF EXISTS feed_articles_ai;
         DROP TRIGGER IF EXISTS feed_articles_ad;
         DROP TRIGGER IF EXISTS feed_articles_au;",
    )
    .map_err(|e| format!("暂停订阅 FTS5 同步失败：{e}"))?;

    // Backfill dedupe_hash & plain_text for pre-V2 rows before rebuilding FTS5.
    let rows: Vec<(String, String, String, String, String)> = {
        let mut stmt = conn
            .prepare(
                "SELECT id, url, title, content, summary
                 FROM feed_articles
                 WHERE dedupe_hash = '' OR (plain_text = '' AND (content != '' OR summary != ''))",
            )
            .map_err(|e| format!("读取历史文章用于 V2 回填失败：{e}"))?;
        let iter = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                ))
            })
            .map_err(|e| format!("遍历历史文章失败：{e}"))?;
        iter.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("解析历史文章失败：{e}"))?
    };

    if !rows.is_empty() {
        let mut update_stmt = conn
            .prepare("UPDATE feed_articles SET dedupe_hash = ?1, plain_text = ?2 WHERE id = ?3")
            .map_err(|e| format!("准备回填历史文章语句失败：{e}"))?;
        for (id, url, title, content, summary) in rows {
            let dedupe = compute_dedupe_hash(&url, &title);
            let plain = if !content.is_empty() {
                strip_html_to_plain(&content)
            } else {
                strip_html_to_plain(&summary)
            };
            update_stmt
                .execute(params![dedupe, plain, id])
                .map_err(|e| format!("回填历史文章索引字段失败：{e}"))?;
        }
    }

    conn.execute_batch(FTS_AND_V2_INDEXES_SQL)
        .map_err(|e| format!("初始化订阅 FTS5 与 V2 索引失败：{e}"))?;
    conn.execute(
        "INSERT INTO feed_articles_fts(feed_articles_fts) VALUES('rebuild')",
        [],
    )
    .map_err(|e| format!("重建订阅 FTS5 全文索引失败：{e}"))?;
    conn.execute_batch(FTS_TRIGGERS_SQL)
        .map_err(|e| format!("启用订阅 FTS5 同步失败：{e}"))?;

    Ok(())
}

const COVER_INDEX_SQL: &str = "
CREATE INDEX IF NOT EXISTS idx_feed_articles_cover_pub
    ON feed_articles(published_at DESC)
    WHERE hidden = 0 AND image_url IS NOT NULL AND image_url != '';
";

pub fn init_schema_in_memory(conn: &Connection) -> Result<(), String> {
    conn.execute_batch("PRAGMA foreign_keys = ON;")
        .map_err(|e| format!("启用内存库外键约束失败：{e}"))?;
    conn.execute_batch(SCHEMA)
        .map_err(|e| format!("初始化内存订阅数据库失败：{e}"))?;
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_feed_articles_audio ON feed_articles(audio_url) WHERE audio_url IS NOT NULL;",
        [],
    )
    .map_err(|e| format!("创建音频索引失败：{e}"))?;
    migrate_to_v2(conn)?;
    conn.execute_batch(COVER_INDEX_SQL)
        .map_err(|e| format!("创建封面文章局部索引失败：{e}"))?;
    conn.pragma_update(None, "user_version", SCHEMA_VERSION)
        .map_err(|e| format!("写入内存库版本号失败：{e}"))?;
    Ok(())
}

pub fn open(path: &std::path::Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(|e| format!("无法打开订阅数据库：{e}"))?;
    conn.execute_batch(
        "PRAGMA foreign_keys = ON;
         PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA busy_timeout = 5000;
         PRAGMA journal_size_limit = 8388608;",
    )
    .map_err(|e| format!("启用订阅数据库关联约束失败：{e}"))?;
    let version: i64 = conn
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|e| format!("Cannot read feed schema version: {e}"))?;
    if version > SCHEMA_VERSION {
        return Err(format!("Unsupported feed database version: {version}"));
    }
    if version < SCHEMA_VERSION {
        conn.execute_batch("BEGIN IMMEDIATE")
            .map_err(|e| format!("Cannot begin feed migration: {e}"))?;
        let migrate_result = (|| -> Result<(), String> {
            let mut current_version: i64 = conn
                .pragma_query_value(None, "user_version", |row| row.get(0))
                .map_err(|e| format!("Cannot read feed schema version: {e}"))?;
            if current_version == 0 {
                conn.execute_batch(SCHEMA)
                    .map_err(|e| format!("初始化订阅数据库结构失败：{e}"))?;

                // 增量热迁移：为已有数据库扩展音频与封面字段
                ensure_column(&conn, "feed_articles", "audio_url", "TEXT")?;
                ensure_column(&conn, "feed_articles", "audio_type", "TEXT")?;
                ensure_column(&conn, "feed_articles", "audio_duration", "INTEGER")?;
                ensure_column(&conn, "feed_articles", "image_url", "TEXT")?;
                conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_feed_articles_audio ON feed_articles(audio_url) WHERE audio_url IS NOT NULL;",
                    [],
                )
                .map_err(|e| format!("Cannot create feed audio index: {e}"))?;

                conn.execute(
                    "UPDATE feed_channels SET category = CASE
                        WHEN trim(category) = '' THEN '默认分类'
                        ELSE trim(category)
                     END",
                    [],
                )
                .map_err(|e| format!("规范化订阅分类失败：{e}"))?;
                backfill_categories(&conn)?;
                repair_category_color_collisions(&conn)?;
                conn.execute_batch(
                    "CREATE UNIQUE INDEX IF NOT EXISTS idx_feed_categories_color
                     ON feed_categories(color);",
                )
                .map_err(|e| format!("建立订阅分类颜色唯一约束失败：{e}"))?;

                conn.pragma_update(None, "user_version", 1)
                    .map_err(|e| format!("Cannot record feed schema version: {e}"))?;
                current_version = 1;
            }
            if current_version == 1 {
                migrate_to_v2(&conn)?;
                conn.pragma_update(None, "user_version", SCHEMA_VERSION)
                    .map_err(|e| format!("Cannot record feed V2 schema version: {e}"))?;
            }
            Ok(())
        })();
        match migrate_result {
            Ok(()) => {
                conn.execute_batch("COMMIT")
                    .map_err(|e| format!("Cannot commit feed migration: {e}"))?;
            }
            Err(err) => {
                let _ = conn.execute_batch("ROLLBACK");
                return Err(err);
            }
        }
    }

    conn.execute_batch(COVER_INDEX_SQL)
        .map_err(|e| format!("创建封面文章局部索引失败：{e}"))?;

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0);
    let channel_count: usize = conn
        .query_row("SELECT count(*) FROM feed_channels", [], |r| r.get(0))
        .map_err(|e| format!("Cannot count feed channels: {e}"))?;
    if channel_count == 0 {
        seed_default_sources(&conn, now, false)?;
    }

    Ok(conn)
}

pub fn open_readonly(path: &std::path::Path) -> Result<Connection, String> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("无法打开只读订阅数据库：{e}"))?;
    conn.execute_batch(
        "PRAGMA busy_timeout = 3000;
         PRAGMA query_only = ON;",
    )
    .map_err(|e| format!("配置只读订阅数据库连接失败：{e}"))?;
    Ok(conn)
}

#[derive(Debug, Clone)]
pub struct ChannelRefreshMeta {
    pub pinned: bool,
    pub cover_count: i64,
    pub audio_count: i64,
    pub total_count: i64,
    pub sync_status: String,
    pub last_sync_at: i64,
}

impl ChannelRefreshMeta {
    pub fn is_podcast_channel(&self) -> bool {
        self.audio_count > 0 && self.audio_count * 2 >= self.total_count
    }

    /// 优先级排序：置顶源(0) → 图文文章源(1) → 未抓取新源(2) → 其余文章源(3) → 播客/音频源(4)
    /// 同优先级内健康源先于近期出错源，避免慢源/失败源拖慢首批封面刷新。
    pub fn priority_key(&self) -> (u8, u8, i64) {
        let is_podcast = self.is_podcast_channel();
        let tier = if self.pinned {
            0
        } else if !is_podcast && self.cover_count > 0 {
            1
        } else if !is_podcast && self.total_count == 0 {
            2
        } else if !is_podcast {
            3
        } else {
            4
        };
        let health = if self.sync_status == "error" { 1 } else { 0 };
        let tiebreak = if tier == 1 {
            -self.cover_count
        } else {
            self.last_sync_at
        };
        (tier, health, tiebreak)
    }
}

pub fn list_refresh_priorities(
    conn: &Connection,
) -> Result<HashMap<String, ChannelRefreshMeta>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT c.id,
                    c.pinned,
                    c.sync_status,
                    c.last_sync_at,
                    COALESCE(s.cover_count, 0),
                    COALESCE(s.audio_count, 0),
                    COALESCE(s.total_count, 0)
             FROM feed_channels c
             LEFT JOIN (
                 SELECT channel_id,
                        COUNT(*) FILTER (WHERE image_url IS NOT NULL AND image_url != '') AS cover_count,
                        COUNT(*) FILTER (WHERE audio_url IS NOT NULL AND audio_url != '') AS audio_count,
                        COUNT(*) AS total_count
                 FROM feed_articles
                 WHERE hidden = 0
                 GROUP BY channel_id
             ) s ON s.channel_id = c.id",
        )
        .map_err(|e| format!("查询订阅源刷新优先级失败：{e}"))?;

    let rows = stmt
        .query_map([], |row| {
            let id: String = row.get(0)?;
            let pinned_int: i64 = row.get(1)?;
            Ok((
                id,
                ChannelRefreshMeta {
                    pinned: pinned_int != 0,
                    sync_status: row.get(2)?,
                    last_sync_at: row.get(3)?,
                    cover_count: row.get(4)?,
                    audio_count: row.get(5)?,
                    total_count: row.get(6)?,
                },
            ))
        })
        .map_err(|e| format!("读取订阅源刷新优先级失败：{e}"))?;

    let mut map = HashMap::new();
    for row in rows {
        let (id, meta) = row.map_err(|e| format!("解析订阅源刷新优先级失败：{e}"))?;
        map.insert(id, meta);
    }
    Ok(map)
}

const CATEGORY_COLORS: &[&str] = &[
    "#d6a354", "#6ba8d6", "#70b89a", "#be8ac8", "#d57966", "#8e9fca", "#b4a55f", "#5faeb0",
    "#d58faa", "#8cae72",
];

fn category_hash(name: &str) -> u32 {
    name.as_bytes()
        .iter()
        .fold(2_166_136_261_u32, |hash, byte| {
            (hash ^ u32::from(*byte)).wrapping_mul(16_777_619)
        })
}

fn category_color_candidate(name: &str, used_colors: &HashSet<String>) -> String {
    let hash = category_hash(name);
    let preferred = match name {
        "金融与量化" => Some("#d6a354"),
        "政府与公共机构" => Some("#6ba8d6"),
        "军事与防务安全" => Some("#d57966"),
        "技术博客" => Some("#70b89a"),
        "默认分类" => Some("#8993a4"),
        _ => None,
    };
    if let Some(color) = preferred {
        if !used_colors.contains(color) {
            return color.to_string();
        }
    }

    for offset in 0..CATEGORY_COLORS.len() {
        let index = (hash as usize + offset) % CATEGORY_COLORS.len();
        let color = CATEGORY_COLORS[index];
        if !used_colors.contains(color) {
            return color.to_string();
        }
    }

    // Once the curated palette is exhausted, spread custom categories around
    // the hue wheel. The unique index below enforces this invariant in SQLite.
    for attempt in 0..30_000_u64 {
        let hue_milli = (u64::from(hash) * 1_000 + attempt * 137_508) % 360_000;
        let color = format!(
            "hsl({}.{:03} 52% 58%)",
            hue_milli / 1_000,
            hue_milli % 1_000
        );
        if !used_colors.contains(&color.to_ascii_lowercase()) {
            return color;
        }
    }

    // This path is only reachable after tens of thousands of categories.
    // It remains deterministic and checks the same persisted color set.
    for offset in 0..=u32::MAX {
        let color = format!("#{:06x}", hash.wrapping_add(offset) & 0x00ff_ffff);
        if !used_colors.contains(&color) {
            return color;
        }
    }
    unreachable!("no category colors remain")
}

fn category_colors(conn: &Connection) -> Result<HashSet<String>, String> {
    let mut stmt = conn
        .prepare("SELECT color FROM feed_categories")
        .map_err(|e| format!("读取现有订阅分类颜色失败：{e}"))?;
    let colors = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| format!("遍历现有订阅分类颜色失败：{e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("解析现有订阅分类颜色失败：{e}"))?;
    Ok(colors
        .into_iter()
        .map(|color| color.trim().to_ascii_lowercase())
        .collect())
}

fn repair_category_color_collisions(conn: &Connection) -> Result<(), String> {
    let mut stmt = conn
        .prepare("SELECT name, color FROM feed_categories ORDER BY sort_order, created_at, name")
        .map_err(|e| format!("读取订阅分类颜色失败：{e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| format!("遍历订阅分类颜色失败：{e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("解析订阅分类颜色失败：{e}"))?;
    drop(stmt);

    let mut used_colors = HashSet::new();
    for (name, color) in rows {
        let normalized = color.trim().to_ascii_lowercase();
        if used_colors.insert(normalized) {
            continue;
        }

        let replacement = category_color_candidate(&name, &used_colors);
        conn.execute(
            "UPDATE feed_categories SET color = ?1 WHERE name = ?2",
            params![replacement, name],
        )
        .map_err(|e| format!("修复重复的订阅分类颜色失败：{e}"))?;
        used_colors.insert(replacement.to_ascii_lowercase());
    }
    Ok(())
}

fn ensure_category(conn: &Connection, name: &str, now: i64) -> Result<(), String> {
    let clean = name.trim();
    if clean.is_empty() {
        return Err("分类名称不能为空".to_string());
    }
    let already_exists: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM feed_categories WHERE name = ?1)",
            params![clean],
            |row| row.get(0),
        )
        .map_err(|e| format!("检查订阅分类是否存在失败：{e}"))?;
    if already_exists {
        return Ok(());
    }
    let used_colors = category_colors(conn)?;
    let color = category_color_candidate(clean, &used_colors);
    conn.execute(
        "INSERT INTO feed_categories (name, color, sort_order, created_at)
         VALUES (?1, ?2, COALESCE((SELECT MAX(sort_order) + 1 FROM feed_categories), 0), ?3)
         ON CONFLICT(name) DO NOTHING",
        params![clean, color, now],
    )
    .map_err(|e| format!("保存订阅分类失败：{e}"))?;
    Ok(())
}

fn backfill_categories(conn: &Connection) -> Result<(), String> {
    let mut stmt = conn
        .prepare("SELECT DISTINCT category FROM feed_channels ORDER BY category ASC")
        .map_err(|e| format!("读取已有订阅分类失败：{e}"))?;
    let names = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| format!("遍历已有订阅分类失败：{e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("解析已有订阅分类失败：{e}"))?;
    drop(stmt);

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0);
    ensure_category(conn, "默认分类", now)?;
    for name in names {
        ensure_category(conn, &name, now)?;
    }
    Ok(())
}

pub fn create_category(conn: &Connection, name: &str, now: i64) -> Result<(), String> {
    let clean = name.trim();
    if clean.chars().count() > 40 {
        return Err("分类名称不能超过 40 个字符".to_string());
    }
    if clean.chars().any(char::is_control) {
        return Err("分类名称不能包含控制字符".to_string());
    }
    ensure_category(conn, clean, now)
}

const STARTER_FEEDS: &[(&str, &str, &str, &str)] = &[
    // Finance and quantitative research.
    (
        "金融与量化",
        "Federal Reserve · Press Releases",
        "https://www.federalreserve.gov/feeds/press_all.xml",
        "https://www.federalreserve.gov/",
    ),
    (
        "金融与量化",
        "Federal Reserve · Speeches & Testimony",
        "https://www.federalreserve.gov/feeds/speeches_and_testimony.xml",
        "https://www.federalreserve.gov/",
    ),
    (
        "金融与量化",
        "Federal Reserve · Working Papers",
        "https://www.federalreserve.gov/feeds/working_papers.xml",
        "https://www.federalreserve.gov/",
    ),
    (
        "金融与量化",
        "Federal Reserve · Finance & Economics Discussion Series",
        "https://www.federalreserve.gov/feeds/feds.xml",
        "https://www.federalreserve.gov/",
    ),
    (
        "金融与量化",
        "Federal Reserve · FEDS Notes",
        "https://www.federalreserve.gov/feeds/feds_notes.xml",
        "https://www.federalreserve.gov/",
    ),
    (
        "金融与量化",
        "Federal Reserve · Selected Interest Rates (H.15)",
        "https://www.federalreserve.gov/feeds/h15.xml",
        "https://www.federalreserve.gov/",
    ),
    (
        "金融与量化",
        "TreasuryDirect · Offering Announcements",
        "https://www.treasurydirect.gov/TA_WS/securities/announced/rss",
        "https://www.treasurydirect.gov/",
    ),
    (
        "金融与量化",
        "TreasuryDirect · Auction Results",
        "https://www.treasurydirect.gov/TA_WS/securities/auctioned/rss",
        "https://www.treasurydirect.gov/",
    ),
    (
        "金融与量化",
        "TreasuryDirect · Debt to the Penny",
        "https://www.treasurydirect.gov/NP_WS/debt/feeds/recent",
        "https://www.treasurydirect.gov/",
    ),
    (
        "金融与量化",
        "Financial Stability Board · Press Releases",
        "https://www.fsb.org/wordpress/content_type/press-releases/feed/",
        "https://www.fsb.org/",
    ),
    (
        "金融与量化",
        "New York Fed · Liberty Street Economics",
        "https://libertystreeteconomics.newyorkfed.org/feed/",
        "https://libertystreeteconomics.newyorkfed.org/",
    ),
    (
        "金融与量化",
        "Quantpedia · Quantitative Trading Research",
        "https://quantpedia.com/feed/",
        "https://quantpedia.com/",
    ),
    (
        "金融与量化",
        "Alpha Architect · Quantitative Investing Research",
        "https://alphaarchitect.com/feed/",
        "https://alphaarchitect.com/",
    ),
    (
        "金融与量化",
        "European Central Bank · The ECB Podcast",
        "https://www.ecb.europa.eu/rss/podcast.html",
        "https://www.ecb.europa.eu/press/podcasts/",
    ),
    (
        "金融与量化",
        "International Monetary Fund · IMF Podcasts",
        "https://feeds.simplecast.com/7xXq1w_K",
        "https://www.imf.org/en/News/Podcasts",
    ),
    (
        "金融与量化",
        "Goldman Sachs · Exchanges",
        "https://feeds.megaphone.fm/GLD4133496924",
        "https://www.goldmansachs.com/insights/series/exchanges-at-goldman-sachs",
    ),
    (
        "金融与量化",
        "Morgan Stanley · Thoughts on the Market",
        "https://feeds.megaphone.fm/thoughtsonmarket",
        "https://www.morganstanley.com/ideas/thoughts-on-the-market",
    ),
    (
        "金融与量化",
        "Bloomberg · Odd Lots",
        "https://feeds.megaphone.fm/BLM2451951590",
        "https://www.bloomberg.com/oddlots",
    ),
    // 军事与防务安全：全球顶尖防务播客、战略智库与军事前沿研究
    (
        "军事与防务安全",
        "西点军校现代战争研究所 · MWI Podcast",
        "https://mwi.westpoint.edu/feed/podcast/",
        "https://mwi.westpoint.edu/category/podcasts/",
    ),
    (
        "军事与防务安全",
        "War on the Rocks · 战略与防务播客",
        "https://warontherocks.libsyn.com/rss",
        "https://warontherocks.com/",
    ),
    (
        "军事与防务安全",
        "美国海军学会 · USNI Proceedings Podcast",
        "https://feeds.buzzsprout.com/269098.rss",
        "https://www.usni.org/magazines/proceedings/proceedings-podcast",
    ),
    (
        "军事与防务安全",
        "战略与国际研究中心 · CSIS Defense360",
        "https://feeds.simplecast.com/4S9i1V4_",
        "https://defense360.csis.org/",
    ),
    (
        "军事与防务安全",
        "美国国防部 · U.S. Department of Defense News",
        "https://www.defense.gov/DesktopModules/ArticleCS/RSS.ashx?ContentType=1&Site=945",
        "https://www.defense.gov/News/",
    ),
    (
        "军事与防务安全",
        "兰德公司 · RAND National Security Research",
        "https://www.rand.org/topics/national-security-and-terrorism.xml",
        "https://www.rand.org/",
    ),
    (
        "军事与防务安全",
        "英国皇家联合军种防务所 · RUSI Defense Podcast",
        "https://feeds.acast.com/public/shows/the-western-way-of-war",
        "https://rusi.org/",
    ),
    // Public institutions across the United States, China, Japan and the EU.
    (
        "政府与公共机构",
        "U.S. Census Bureau · Economic Indicators",
        "https://www.census.gov/economic-indicators/indicator.xml",
        "https://www.census.gov/economic-indicators/",
    ),
    (
        "政府与公共机构",
        "U.S. Census Bureau · Press Releases",
        "https://www.census.gov/content/census/en/newsroom/press-releases.xml",
        "https://www.census.gov/newsroom.html",
    ),
    (
        "政府与公共机构",
        "U.S. Bureau of Labor Statistics · Latest Releases",
        "https://www.bls.gov/feed/bls_latest.rss",
        "https://www.bls.gov/",
    ),
    (
        "政府与公共机构",
        "U.S. Bureau of Economic Analysis · Current Releases",
        "https://apps.bea.gov/rss/rss.xml",
        "https://www.bea.gov/news/current-releases",
    ),
    (
        "政府与公共机构",
        "国家统计局 · 最新发布",
        "https://www.stats.gov.cn/sj/zxfb/rss.xml",
        "https://www.stats.gov.cn/",
    ),
    (
        "政府与公共机构",
        "国家统计局 · 数据解读",
        "https://www.stats.gov.cn/sj/sjjd/rss.xml",
        "https://www.stats.gov.cn/",
    ),
    (
        "政府与公共机构",
        "Japan Ministry of Finance · What's New",
        "https://www.mof.go.jp/english/news.rss",
        "https://www.mof.go.jp/english/",
    ),
    (
        "政府与公共机构",
        "Bank of Japan · What's New",
        "https://www.boj.or.jp/en/rss/whatsnew.xml",
        "https://www.boj.or.jp/en/",
    ),
    (
        "政府与公共机构",
        "Bank of Japan · Statistics",
        "https://www.boj.or.jp/en/rss/statistics.xml",
        "https://www.boj.or.jp/en/statistics/",
    ),
    (
        "政府与公共机构",
        "European Central Bank · Press Releases",
        "https://www.ecb.europa.eu/rss/press.html",
        "https://www.ecb.europa.eu/press/",
    ),
    (
        "政府与公共机构",
        "European Central Bank · Statistical Press Releases",
        "https://www.ecb.europa.eu/rss/statpress.html",
        "https://www.ecb.europa.eu/stats/",
    ),
    (
        "政府与公共机构",
        "European Central Bank · Blog",
        "https://www.ecb.europa.eu/rss/blog.html",
        "https://www.ecb.europa.eu/press/blog/",
    ),
    (
        "政府与公共机构",
        "European Central Bank · Publications",
        "https://www.ecb.europa.eu/rss/pub.html",
        "https://www.ecb.europa.eu/pub/",
    ),
    // Technology publishers and engineering blogs. Rust is included for clean installs;
    // existing subscriptions are deduplicated by URL.
    (
        "技术博客",
        "Rust 官方博客",
        "https://blog.rust-lang.org/feed.xml",
        "https://blog.rust-lang.org/",
    ),
    (
        "技术博客",
        "GitHub Blog",
        "https://github.blog/feed/",
        "https://github.blog/",
    ),
    (
        "技术博客",
        "GitHub Changelog",
        "https://github.blog/changelog/feed/",
        "https://github.blog/changelog/",
    ),
    (
        "技术博客",
        "Cloudflare Blog",
        "https://blog.cloudflare.com/rss/",
        "https://blog.cloudflare.com/",
    ),
    (
        "技术博客",
        "Kubernetes Blog",
        "https://kubernetes.io/feed.xml",
        "https://kubernetes.io/blog/",
    ),
    (
        "技术博客",
        "Mozilla Hacks",
        "https://hacks.mozilla.org/feed/",
        "https://hacks.mozilla.org/",
    ),
    (
        "技术博客",
        "AWS News Blog",
        "https://aws.amazon.com/blogs/aws/feed/",
        "https://aws.amazon.com/blogs/aws/",
    ),
    (
        "技术博客",
        "Go Blog",
        "https://go.dev/blog/feed.atom",
        "https://go.dev/blog/",
    ),
    (
        "技术博客",
        "Python Insider",
        "https://blog.python.org/feeds/posts/default",
        "https://blog.python.org/",
    ),
    (
        "技术博客",
        "TypeScript Blog",
        "https://devblogs.microsoft.com/typescript/feed/",
        "https://devblogs.microsoft.com/typescript/",
    ),
];

pub fn seed_default_sources(
    conn: &Connection,
    now: i64,
    force: bool,
) -> Result<Vec<String>, String> {
    const SEED_KEY: &str = "starter-feeds-v3-podcast-military";
    let already_seeded: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM feed_seed_state WHERE key = ?1)",
            params![SEED_KEY],
            |row| row.get(0),
        )
        .map_err(|e| format!("检查默认订阅源状态失败：{e}"))?;

    if already_seeded && !force {
        return Ok(Vec::new());
    }

    let mut added_ids = Vec::new();
    const LEGACY_CFA_URL: &str = "https://blogs.cfainstitute.org/investor/feed/";
    conn.execute(
        "DELETE FROM feed_channels
         WHERE url = ?1
           AND title = ?2
           AND NOT EXISTS (
               SELECT 1 FROM feed_articles WHERE feed_articles.channel_id = feed_channels.id
           )",
        params![LEGACY_CFA_URL, "CFA Institute · Enterprising Investor"],
    )
    .map_err(|e| format!("清理无文章的旧 CFA RSS 地址失败：{e}"))?;

    const LEGACY_BEA_URL: &str = "https://www.bea.gov/news/current-releases/rss.xml";
    const CURRENT_BEA_URL: &str = "https://apps.bea.gov/rss/rss.xml";
    let legacy_bea_id: Option<String> = conn
        .query_row(
            "SELECT id FROM feed_channels
             WHERE url = ?1
               AND NOT EXISTS (SELECT 1 FROM feed_channels WHERE url = ?2)",
            params![LEGACY_BEA_URL, CURRENT_BEA_URL],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("查找旧 BEA 订阅地址失败：{e}"))?;
    if let Some(id) = legacy_bea_id {
        conn.execute(
            "UPDATE feed_channels SET
                url = ?1,
                sync_status = 'idle',
                error_message = NULL,
                last_sync_at = 0,
                updated_at = ?2
             WHERE id = ?3",
            params![CURRENT_BEA_URL, now, id],
        )
        .map_err(|e| format!("迁移 BEA 订阅地址失败：{e}"))?;
        added_ids.push(id);
    }

    for (category, title, url, site_url) in STARTER_FEEDS {
        ensure_category(conn, category, now)?;
        let id = Uuid::new_v4().to_string();
        let inserted = conn
            .execute(
                "INSERT OR IGNORE INTO feed_channels (
                    id, url, title, description, site_url, category, icon,
                    sync_status, error_message, last_sync_at, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, NULL, ?4, ?5, NULL, 'idle', NULL, 0, ?6, ?6)",
                params![id, url, title, site_url, category, now],
            )
            .map_err(|e| format!("预置订阅源失败（{title}）：{e}"))?;
        if inserted > 0 {
            added_ids.push(id);
        }
    }

    conn.execute(
        "INSERT INTO feed_seed_state (key, applied_at) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET applied_at = ?2",
        params![SEED_KEY, now],
    )
    .map_err(|e| format!("保存默认订阅源状态失败：{e}"))?;
    Ok(added_ids)
}

const CHANNEL_SELECT_COLS: &str = "id, url, title, description, site_url, category, icon, sync_status, error_message, last_sync_at, created_at, updated_at, etag, last_modified, pinned, pinned_at, keep_limit, pruned_before, always_load_full, sort_order";

pub fn upsert_channel(
    conn: &Connection,
    input: &ChannelInput,
    now: i64,
) -> Result<FeedChannel, String> {
    let category = input
        .category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("默认分类");
    ensure_category(conn, category, now)?;

    if let Some(existing_id) = &input.id {
        // 使用 COALESCE 避免编辑标题/分类时把已抓取的简介与站点地址覆盖为 NULL。
        conn.execute(
            "UPDATE feed_channels SET
                title = ?1,
                description = COALESCE(?2, description),
                site_url = COALESCE(?3, site_url),
                category = ?4,
                updated_at = ?5
            WHERE id = ?6",
            params![
                input.title.trim(),
                input.description.as_deref(),
                input.site_url.as_deref(),
                category,
                now,
                existing_id
            ],
        )
        .map_err(|e| format!("更新订阅源失败：{e}"))?;

        get_channel(conn, existing_id)?.ok_or_else(|| "订阅源不存在".to_string())
    } else {
        let existing: Option<FeedChannel> = conn
            .query_row(
                &format!("SELECT {CHANNEL_SELECT_COLS} FROM feed_channels WHERE url = ?1"),
                params![input.url.trim()],
                map_row_to_channel,
            )
            .optional()
            .map_err(|e| format!("查询订阅源失败：{e}"))?;

        if let Some(mut ch) = existing {
            ch.title = input.title.trim().to_string();
            ch.category = category.to_string();
            ch.updated_at = now;
            conn.execute(
                "UPDATE feed_channels SET title = ?1, category = ?2, updated_at = ?3 WHERE id = ?4",
                params![ch.title, ch.category, now, ch.id],
            )
            .map_err(|e| format!("更新已有订阅源失败：{e}"))?;
            Ok(ch)
        } else {
            let id = Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO feed_channels (
                    id, url, title, description, site_url, category, icon,
                    sync_status, error_message, last_sync_at, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, 'idle', NULL, 0, ?7, ?7)",
                params![
                    id,
                    input.url.trim(),
                    input.title.trim(),
                    input.description.as_deref(),
                    input.site_url.as_deref(),
                    category,
                    now
                ],
            )
            .map_err(|e| format!("添加订阅源失败：{e}"))?;

            get_channel(conn, &id)?.ok_or_else(|| "添加订阅源后未找到记录".to_string())
        }
    }
}

pub fn batch_import_channels(
    conn: &Connection,
    inputs: &[ChannelInput],
    now: i64,
) -> Result<Vec<String>, String> {
    if inputs.is_empty() {
        return Ok(Vec::new());
    }
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("开启 OPML 批量导入事务失败：{e}"))?;
    let mut imported_ids = Vec::with_capacity(inputs.len());
    for input in inputs {
        if input.url.trim().is_empty() {
            continue;
        }
        let ch = upsert_channel(&tx, input, now)?;
        imported_ids.push(ch.id);
    }
    tx.commit()
        .map_err(|e| format!("提交 OPML 批量导入事务失败：{e}"))?;
    Ok(imported_ids)
}

pub fn get_channel(conn: &Connection, id: &str) -> Result<Option<FeedChannel>, String> {
    conn.query_row(
        &format!("SELECT {CHANNEL_SELECT_COLS} FROM feed_channels WHERE id = ?1"),
        params![id],
        map_row_to_channel,
    )
    .optional()
    .map_err(|e| format!("获取订阅源失败：{e}"))
}

pub fn list_channel_article_assets(
    conn: &Connection,
    channel_id: &str,
) -> Result<Vec<(String, Option<String>)>, String> {
    let mut stmt = conn
        .prepare("SELECT id, audio_url FROM feed_articles WHERE channel_id = ?1")
        .map_err(|e| format!("查询待清理频道文章失败：{e}"))?;
    let rows = stmt
        .query_map(params![channel_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
        })
        .map_err(|e| format!("遍历待清理频道文章失败：{e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("解析待清理频道文章失败：{e}"))?;
    Ok(rows)
}

pub fn delete_channel(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM feed_channels WHERE id = ?1", params![id])
        .map_err(|e| format!("删除订阅源失败：{e}"))?;
    Ok(())
}

pub fn delete_category(conn: &Connection, name: &str) -> Result<(), String> {
    let clean = name.trim();
    if clean.is_empty() || clean == "默认分类" {
        return Err("默认分类不可删除".to_string());
    }
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("开启删除分类事务失败：{e}"))?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    ensure_category(&tx, "默认分类", now)?;
    tx.execute(
        "UPDATE feed_channels SET category = '默认分类', updated_at = ?1 WHERE category = ?2",
        params![now, clean],
    )
    .map_err(|e| format!("迁移该分类下订阅源失败：{e}"))?;
    tx.execute("DELETE FROM feed_categories WHERE name = ?1", params![clean])
        .map_err(|e| format!("删除订阅分类失败：{e}"))?;
    tx.commit()
        .map_err(|e| format!("提交删除分类事务失败：{e}"))?;
    Ok(())
}

pub fn rename_category(conn: &Connection, name: &str, new_name: &str, now: i64) -> Result<(), String> {
    let name = name.trim();
    let new_name = new_name.trim();
    if name == new_name { return Ok(()); }
    if name.is_empty() || name == "默认分类" || new_name.is_empty() ||
        new_name.chars().count() > 40 || new_name.chars().any(char::is_control) {
        return Err("保留默认分类，新名称需为 1–40 个字符".into());
    }
    let tx = conn.unchecked_transaction().map_err(|error| error.to_string())?;
    let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM feed_categories WHERE name = ?1)", [new_name], |row| row.get(0))
        .map_err(|error| error.to_string())?;
    if exists || new_name == "默认分类" { return Err("目标分类已存在".into()); }
    let changed = tx.execute("UPDATE feed_categories SET name = ?1 WHERE name = ?2", params![new_name, name])
        .map_err(|error| error.to_string())?;
    if changed == 0 { return Err("原分类不存在".into()); }
    tx.execute("UPDATE feed_channels SET category = ?1, updated_at = ?2 WHERE category = ?3", params![new_name, now, name])
        .map_err(|error| error.to_string())?;
    tx.commit().map_err(|error| error.to_string())
}

pub fn set_channel_icon(conn: &Connection, id: &str, icon: &str) -> Result<(), String> {
    conn.execute(
        "UPDATE feed_channels SET icon = ?1 WHERE id = ?2",
        params![icon, id],
    )
    .map_err(|e| format!("保存订阅源图标失败：{e}"))?;
    Ok(())
}

pub fn list_channels_missing_icon(conn: &Connection) -> Result<Vec<(String, String)>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, COALESCE(NULLIF(trim(site_url), ''), url)
             FROM feed_channels
             WHERE icon IS NULL",
        )
        .map_err(|e| format!("查询缺失图标的订阅源失败：{e}"))?;
    let rows = stmt
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
        .map_err(|e| format!("遍历缺失图标的订阅源失败：{e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("解析缺失图标的订阅源失败：{e}"))?;
    Ok(rows)
}

pub fn set_channel_options(
    conn: &Connection,
    id: &str,
    pinned: Option<bool>,
    always_load_full: Option<bool>,
    keep_limit: Option<i64>,
    now: i64,
) -> Result<FeedChannel, String> {
    if let Some(pin) = pinned {
        let pin_int = if pin { 1 } else { 0 };
        let pin_at = if pin { Some(now) } else { None };
        conn.execute(
            "UPDATE feed_channels SET pinned = ?1, pinned_at = ?2, updated_at = ?3 WHERE id = ?4",
            params![pin_int, pin_at, now, id],
        )
        .map_err(|e| format!("更新订阅源置顶状态失败：{e}"))?;
    }
    if let Some(full) = always_load_full {
        conn.execute(
            "UPDATE feed_channels SET always_load_full = ?1, updated_at = ?2 WHERE id = ?3",
            params![if full { 1 } else { 0 }, now, id],
        )
        .map_err(|e| format!("更新始终加载全文开关失败：{e}"))?;
    }
    if let Some(limit) = keep_limit {
        let clamped = limit.max(0);
        conn.execute(
            "UPDATE feed_channels SET keep_limit = ?1, updated_at = ?2 WHERE id = ?3",
            params![clamped, now, id],
        )
        .map_err(|e| format!("更新单源文章保留上限失败：{e}"))?;
        if clamped > 0 {
            let _ = enforce_channel_keep_limit(conn, id)?;
        }
    }
    get_channel(conn, id)?.ok_or_else(|| "订阅源不存在".to_string())
}

pub fn enforce_channel_keep_limit(
    conn: &Connection,
    channel_id: &str,
) -> Result<Vec<(String, Option<String>)>, String> {
    let keep_limit: i64 = conn
        .query_row(
            "SELECT keep_limit FROM feed_channels WHERE id = ?1",
            params![channel_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("读取订阅源保留上限失败：{e}"))?
        .unwrap_or(0);

    if keep_limit <= 0 {
        return Ok(Vec::new());
    }

    let to_delete: Vec<(String, Option<String>)> = {
        let mut stmt = conn
            .prepare(
                "SELECT id, audio_url FROM feed_articles
                 WHERE channel_id = ?1
                   AND starred = 0
                   AND id NOT IN (
                       SELECT id FROM feed_articles
                       WHERE channel_id = ?1
                       ORDER BY published_at DESC, created_at DESC
                       LIMIT ?2
                   )",
            )
            .map_err(|e| format!("查询超限文章失败：{e}"))?;
        let iter = stmt
            .query_map(params![channel_id, keep_limit], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
            })
            .map_err(|e| format!("遍历超限文章失败：{e}"))?;
        iter.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("解析超限文章失败：{e}"))?
    };

    if to_delete.is_empty() {
        return Ok(Vec::new());
    }

    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("开启保留清理事务失败：{e}"))?;
    {
        let mut del = tx
            .prepare_cached("DELETE FROM feed_articles WHERE id = ?1")
            .map_err(|e| format!("准备删除超限文章失败：{e}"))?;
        for (id, _) in &to_delete {
            del.execute(params![id])
                .map_err(|e| format!("删除超限文章失败：{e}"))?;
        }
    }
    tx.commit()
        .map_err(|e| format!("提交保留清理事务失败：{e}"))?;
    Ok(to_delete)
}

pub fn stored_guids_for_channel(
    conn: &Connection,
    channel_id: &str,
    guids: &[String],
) -> HashSet<String> {
    let mut known = HashSet::new();
    let Ok(mut stmt) =
        conn.prepare_cached("SELECT 1 FROM feed_articles WHERE channel_id = ?1 AND guid = ?2")
    else {
        return known;
    };
    for guid in guids {
        if stmt
            .query_row(params![channel_id, guid], |_| Ok(()))
            .optional()
            .ok()
            .flatten()
            .is_some()
        {
            known.insert(guid.clone());
        }
    }
    known
}

pub fn save_article_full_content(
    conn: &Connection,
    article_id: &str,
    full_html: &str,
    plain_text: &str,
    reading_time_min: i64,
) -> Result<FeedArticle, String> {
    conn.execute(
        "UPDATE feed_articles SET
            feed_content = COALESCE(feed_content, content),
            content = ?1,
            plain_text = ?2,
            reading_time_min = ?3,
            engaged = 1
         WHERE id = ?4",
        params![full_html, plain_text, reading_time_min, article_id],
    )
    .map_err(|e| format!("保存提取后的全文失败：{e}"))?;

    get_article(conn, article_id)?.ok_or_else(|| "文章不存在".to_string())
}

pub fn revert_article_full_content(
    conn: &Connection,
    article_id: &str,
) -> Result<FeedArticle, String> {
    let backup: Option<String> = conn
        .query_row(
            "SELECT feed_content FROM feed_articles WHERE id = ?1",
            params![article_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("读取原始摘要备份失败：{e}"))?
        .flatten();

    if let Some(orig) = backup {
        let plain = strip_html_to_plain(&orig);
        let mins = (plain.chars().filter(|c| !c.is_whitespace()).count() as f64 / 450.0)
            .ceil()
            .max(1.0) as i64;
        conn.execute(
            "UPDATE feed_articles SET content = ?1, feed_content = NULL, plain_text = ?2, reading_time_min = ?3 WHERE id = ?4",
            params![orig, plain, mins, article_id],
        )
        .map_err(|e| format!("恢复原始 RSS 内容失败：{e}"))?;
    }

    get_article(conn, article_id)?.ok_or_else(|| "文章不存在".to_string())
}

pub fn clear_all_full_text_cache(conn: &Connection) -> Result<usize, String> {
    let rows: Vec<(String, String)> = {
        let mut stmt = conn
            .prepare("SELECT id, feed_content FROM feed_articles WHERE feed_content IS NOT NULL")
            .map_err(|e| format!("查询全文缓存列表失败：{e}"))?;
        let iter = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| format!("遍历全文缓存列表失败：{e}"))?;
        iter.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("解析全文缓存列表失败：{e}"))?
    };

    if rows.is_empty() {
        return Ok(0);
    }

    let count = rows.len();
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("开启释放全文缓存事务失败：{e}"))?;
    {
        let mut stmt = tx
            .prepare_cached(
                "UPDATE feed_articles SET content = ?1, feed_content = NULL, plain_text = ?2 WHERE id = ?3",
            )
            .map_err(|e| format!("准备恢复全文缓存语句失败：{e}"))?;
        for (id, orig) in rows {
            let plain = strip_html_to_plain(&orig);
            stmt.execute(params![orig, plain, id])
                .map_err(|e| format!("恢复原始摘要失败：{e}"))?;
        }
    }
    tx.commit()
        .map_err(|e| format!("提交释放全文缓存事务失败：{e}"))?;
    Ok(count)
}

pub fn prune_old_read_articles(
    conn: &Connection,
    days: i64,
    now: i64,
) -> Result<Vec<(String, Option<String>)>, String> {
    let cutoff = now - days.max(1) * 86_400;
    let doomed: Vec<(String, Option<String>)> = {
        let mut stmt = conn
            .prepare(
                "SELECT id, audio_url FROM feed_articles
                 WHERE read_status = 'read' AND starred = 0 AND published_at > 0 AND published_at < ?1",
            )
            .map_err(|e| format!("查询待清理过期已读文章失败：{e}"))?;
        let iter = stmt
            .query_map(params![cutoff], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
            })
            .map_err(|e| format!("遍历待清理过期已读文章失败：{e}"))?;
        iter.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("解析待清理过期已读文章失败：{e}"))?
    };

    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("开启过期清理事务失败：{e}"))?;
    if !doomed.is_empty() {
        tx.execute(
            "DELETE FROM feed_articles
             WHERE read_status = 'read' AND starred = 0 AND published_at > 0 AND published_at < ?1",
            params![cutoff],
        )
        .map_err(|e| format!("删除过期已读文章失败：{e}"))?;
    }
    // 记录清理水位，防止旧文在下次刷新时从 XML 中再次复活为未读。
    tx.execute(
        "UPDATE feed_channels SET pruned_before = MAX(COALESCE(pruned_before, 0), ?1)",
        params![cutoff],
    )
    .map_err(|e| format!("更新订阅源清理水位失败：{e}"))?;
    tx.commit()
        .map_err(|e| format!("提交过期清理事务失败：{e}"))?;
    Ok(doomed)
}

pub fn compact_database(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "PRAGMA wal_checkpoint(TRUNCATE);
         INSERT INTO feed_articles_fts(feed_articles_fts) VALUES('optimize');
         VACUUM;
         PRAGMA wal_checkpoint(TRUNCATE);",
    )
    .map_err(|e| format!("压缩订阅数据库失败：{e}"))
}

pub fn wal_checkpoint_truncate(conn: &Connection) {
    let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
}

pub fn db_storage_metrics(conn: &Connection) -> Result<(u64, usize, usize, u64), String> {
    let page_size: i64 = conn
        .pragma_query_value(None, "page_size", |r| r.get(0))
        .unwrap_or(4096);
    let freelist_count: i64 = conn
        .pragma_query_value(None, "freelist_count", |r| r.get(0))
        .unwrap_or(0);
    let reclaimable_bytes = (page_size.max(0) as u64).saturating_mul(freelist_count.max(0) as u64);

    let (total_articles, full_text_count, full_text_bytes): (usize, usize, i64) = conn
        .query_row(
            "SELECT COUNT(*),
                    COUNT(feed_content),
                    COALESCE(SUM(CASE WHEN feed_content IS NOT NULL
                                      THEN MAX(LENGTH(content) - LENGTH(feed_content), 0)
                                      ELSE 0 END), 0)
             FROM feed_articles",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|e| format!("统计订阅数据库占用失败：{e}"))?;

    Ok((
        reclaimable_bytes,
        total_articles,
        full_text_count,
        full_text_bytes.max(0) as u64,
    ))
}

pub fn update_channel_sync_status(
    conn: &Connection,
    id: &str,
    status: &str,
    error: Option<&str>,
    last_sync_at: i64,
) -> Result<(), String> {
    if status == "syncing" {
        conn.execute(
            "UPDATE feed_channels SET sync_status = 'syncing', error_message = NULL WHERE id = ?1",
            params![id],
        )
        .map_err(|e| format!("更新同步中状态失败：{e}"))?;
        return Ok(());
    }
    conn.execute(
        "UPDATE feed_channels SET sync_status = ?1, error_message = ?2, last_sync_at = ?3, updated_at = ?3 WHERE id = ?4",
        params![status, error, last_sync_at, id],
    )
    .map_err(|e| format!("更新同步状态失败：{e}"))?;
    Ok(())
}

pub fn update_channel_http_cache(
    conn: &Connection,
    id: &str,
    etag: Option<&str>,
    last_modified: Option<&str>,
    now: i64,
) -> Result<(), String> {
    conn.execute(
        "UPDATE feed_channels SET
            etag = COALESCE(?1, etag),
            last_modified = COALESCE(?2, last_modified),
            updated_at = ?3
         WHERE id = ?4",
        params![etag, last_modified, now, id],
    )
    .map_err(|e| format!("更新 HTTP 缓存头失败：{e}"))?;
    Ok(())
}

pub fn update_channel_metadata(
    conn: &Connection,
    id: &str,
    title: Option<&str>,
    description: Option<&str>,
    site_url: Option<&str>,
    now: i64,
) -> Result<(), String> {
    if let Some(t) = title {
        conn.execute(
            "UPDATE feed_channels SET title = ?1, updated_at = ?2 WHERE id = ?3 AND (title = '' OR title = url)",
            params![t, now, id],
        )
        .ok();
    }
    if let Some(desc) = description {
        conn.execute(
            "UPDATE feed_channels SET description = ?1, updated_at = ?2 WHERE id = ?3 AND description IS NULL",
            params![desc, now, id],
        )
        .ok();
    }
    if let Some(site) = site_url {
        conn.execute(
            "UPDATE feed_channels SET site_url = ?1, updated_at = ?2 WHERE id = ?3 AND site_url IS NULL",
            params![site, now, id],
        )
        .ok();
    }
    Ok(())
}

pub fn list_channels(conn: &Connection) -> Result<Vec<FeedChannel>, String> {
    let mut stmt = conn
        .prepare(&format!(
            "SELECT {CHANNEL_SELECT_COLS}
             FROM feed_channels
             ORDER BY category ASC, sort_order ASC, title COLLATE NOCASE ASC"
        ))
        .map_err(|e| format!("查询订阅列表失败：{e}"))?;

    let iter = stmt
        .query_map([], map_row_to_channel)
        .map_err(|e| format!("遍历订阅列表失败：{e}"))?;

    let mut channels = Vec::new();
    for item in iter {
        channels.push(item.map_err(|e| format!("解析订阅源数据失败：{e}"))?);
    }
    Ok(channels)
}

pub fn upsert_articles(
    conn: &Connection,
    channel_id: &str,
    articles: &[ArticleInput],
    now: i64,
) -> Result<usize, String> {
    if articles.is_empty() {
        return Ok(0);
    }

    let pruned_before: Option<i64> = conn
        .query_row(
            "SELECT pruned_before FROM feed_channels WHERE id = ?1",
            params![channel_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("读取订阅源清理水位失败：{e}"))?
        .flatten();

    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("开启文章批量入库事务失败：{e}"))?;

    let mut inserted_count = 0;
    {
        let mut find_stmt = tx
            .prepare_cached(
                "SELECT id, feed_content IS NOT NULL FROM feed_articles WHERE channel_id = ?1 AND guid = ?2",
            )
            .map_err(|e| format!("准备检测文章语句失败：{e}"))?;
        let mut update_stmt = tx
            .prepare_cached(
                "UPDATE feed_articles SET
                    title = ?1,
                    author = ?2,
                    url = ?3,
                    content = CASE WHEN ?4 != '' THEN ?4 ELSE content END,
                    summary = CASE WHEN ?5 != '' THEN ?5 ELSE summary END,
                    published_at = CASE WHEN ?6 = 1 AND ?7 > 0 THEN ?7 ELSE published_at END,
                    reading_time_min = ?8,
                    audio_url = COALESCE(?9, audio_url),
                    audio_type = COALESCE(?10, audio_type),
                    audio_duration = COALESCE(?11, audio_duration),
                    image_url = COALESCE(?12, image_url),
                    dedupe_hash = CASE WHEN ?13 != '' THEN ?13 ELSE dedupe_hash END,
                    plain_text = CASE WHEN ?14 != '' THEN ?14 ELSE plain_text END
                WHERE id = ?15",
            )
            .map_err(|e| format!("准备更新文章语句失败：{e}"))?;
        let mut update_full_preserved_stmt = tx
            .prepare_cached(
                "UPDATE feed_articles SET
                    title = ?1,
                    author = ?2,
                    url = ?3,
                    feed_content = CASE WHEN ?4 != '' THEN ?4 ELSE feed_content END,
                    summary = CASE WHEN ?5 != '' THEN ?5 ELSE summary END,
                    published_at = CASE WHEN ?6 = 1 AND ?7 > 0 THEN ?7 ELSE published_at END,
                    audio_url = COALESCE(?8, audio_url),
                    audio_type = COALESCE(?9, audio_type),
                    audio_duration = COALESCE(?10, audio_duration),
                    image_url = COALESCE(?11, image_url),
                    dedupe_hash = CASE WHEN ?12 != '' THEN ?12 ELSE dedupe_hash END
                WHERE id = ?13",
            )
            .map_err(|e| format!("准备保留全文更新语句失败：{e}"))?;
        let mut insert_stmt = tx
            .prepare_cached(
                "INSERT INTO feed_articles (
                    id, channel_id, guid, title, author, url, content, summary,
                    published_at, read_status, starred, reading_time_min, created_at,
                    audio_url, audio_type, audio_duration, image_url,
                    dedupe_hash, plain_text
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'unread', 0, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
            )
            .map_err(|e| format!("准备插入文章语句失败：{e}"))?;

        for a in articles {
            let dedupe_hash = if a.dedupe_hash.is_empty() {
                compute_dedupe_hash(&a.url, &a.title)
            } else {
                a.dedupe_hash.clone()
            };
            let plain_text = if a.plain_text.is_empty() {
                if !a.content.is_empty() {
                    strip_html_to_plain(&a.content)
                } else {
                    strip_html_to_plain(&a.summary)
                }
            } else {
                a.plain_text.clone()
            };

            let existing: Option<(String, bool)> = find_stmt
                .query_row(params![channel_id, a.guid], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()
                .map_err(|e| format!("检测文章是否存在失败：{e}"))?;

            if let Some((existing_id, has_full_backup)) = existing {
                let explicit_flag = if a.has_explicit_published_at { 1 } else { 0 };
                if has_full_backup {
                    update_full_preserved_stmt
                        .execute(params![
                            a.title,
                            a.author.as_deref(),
                            a.url,
                            a.content,
                            a.summary,
                            explicit_flag,
                            a.published_at,
                            a.audio_url.as_deref(),
                            a.audio_type.as_deref(),
                            a.audio_duration,
                            a.image_url.as_deref(),
                            dedupe_hash,
                            existing_id
                        ])
                        .map_err(|e| format!("更新已抓取全文文章元数据失败：{e}"))?;
                } else {
                    update_stmt
                        .execute(params![
                            a.title,
                            a.author.as_deref(),
                            a.url,
                            a.content,
                            a.summary,
                            explicit_flag,
                            a.published_at,
                            a.reading_time_min,
                            a.audio_url.as_deref(),
                            a.audio_type.as_deref(),
                            a.audio_duration,
                            a.image_url.as_deref(),
                            dedupe_hash,
                            plain_text,
                            existing_id
                        ])
                        .map_err(|e| format!("更新文章内容失败：{e}"))?;
                }
            } else {
                if let Some(cutoff) = pruned_before {
                    if a.published_at > 0 && a.published_at < cutoff {
                        continue;
                    }
                }
                let id = Uuid::new_v4().to_string();
                let effective_pub = if a.published_at > 0 { a.published_at } else { now };
                insert_stmt
                    .execute(params![
                        id,
                        channel_id,
                        a.guid,
                        a.title,
                        a.author.as_deref(),
                        a.url,
                        a.content,
                        a.summary,
                        effective_pub,
                        a.reading_time_min,
                        now,
                        a.audio_url.as_deref(),
                        a.audio_type.as_deref(),
                        a.audio_duration,
                        a.image_url.as_deref(),
                        dedupe_hash,
                        plain_text,
                    ])
                    .map_err(|e| format!("插入文章失败：{e}"))?;
                inserted_count += 1;
            }
        }
    }

    tx.commit()
        .map_err(|e| format!("提交文章批量入库事务失败：{e}"))?;
    Ok(inserted_count)
}

pub fn build_fts_query(raw: &str) -> (Option<String>, Vec<String>) {
    let mut fts_terms = Vec::new();
    let mut short_terms = Vec::new();
    for token in raw.split_whitespace() {
        let cleaned: String = token.chars().filter(|ch| *ch != '"' && *ch != '\0').collect();
        let trimmed = cleaned.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.chars().count() >= 3 {
            fts_terms.push(format!("\"{trimmed}\""));
        } else {
            short_terms.push(trimmed.to_string());
        }
    }
    let fts_match = if fts_terms.is_empty() {
        None
    } else {
        Some(fts_terms.join(" "))
    };
    (fts_match, short_terms)
}

pub fn list_articles(
    conn: &Connection,
    filter: &ArticleFilter,
) -> Result<Vec<FeedArticle>, String> {
    let smart = filter.sort_order.as_deref() == Some("smart");
    let source_stats = if smart {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_secs() as i64);
        crate::feed_home::configure_list_rank(conn, filter.rank_rules.as_ref(), filter.rank_at.unwrap_or(now))?;
        "LEFT JOIN (
           SELECT channel_id, COUNT(*) AS total,
                  SUM(CASE WHEN engaged = 1 OR starred = 1 OR has_translation = 1 THEN 1 ELSE 0 END) AS engaged
           FROM feed_articles WHERE hidden = 0 GROUP BY channel_id
         ) AS src ON src.channel_id = a.channel_id"
    } else {
        ""
    };
    let include_content = filter.include_content.unwrap_or(true);
    let content_expr = if include_content {
        "a.content"
    } else {
        "'' AS content"
    };

    let mut sql = format!(
        "SELECT a.id, a.channel_id, c.title as channel_title, a.guid, a.title, a.author, a.url,
                {content_expr}, a.summary, a.published_at, a.read_status, a.starred, a.reading_time_min, a.created_at,
                a.audio_url, a.audio_type, a.audio_duration, a.image_url, (a.feed_content IS NOT NULL) as has_full_content
         FROM feed_articles a
         JOIN feed_channels c ON a.channel_id = c.id
         {source_stats}
         WHERE a.hidden = 0"
    );

    let mut param_values: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

    if let Some(ch_id) = &filter.channel_id {
        if !ch_id.is_empty() {
            sql.push_str(" AND a.channel_id = ?");
            param_values.push(Box::new(ch_id.clone()));
        }
    }

    if let Some(category) = &filter.category {
        if !category.is_empty() {
            sql.push_str(" AND c.category = ?");
            param_values.push(Box::new(category.clone()));
        }
    }

    if let Some(status) = &filter.read_status {
        if status == "unread" {
            sql.push_str(" AND a.read_status = 'unread'");
        } else if status == "read" {
            sql.push_str(" AND a.read_status = 'read'");
        }
    }

    if let Some(is_starred) = filter.starred {
        sql.push_str(" AND a.starred = ?");
        param_values.push(Box::new(if is_starred { 1 } else { 0 }));
    }

    match filter.has_audio {
        Some(true) => {
            sql.push_str(" AND a.audio_url IS NOT NULL AND trim(a.audio_url) != ''");
        }
        Some(false) => {
            sql.push_str(" AND (a.audio_url IS NULL OR trim(a.audio_url) = '')");
        }
        None => {}
    }

    if filter.dedupe == Some(true) {
        sql.push_str(
            " AND (a.dedupe_hash = '' OR a.rowid IN (
                SELECT MIN(rowid) FROM feed_articles WHERE hidden = 0 AND dedupe_hash != '' GROUP BY dedupe_hash
            ))",
        );
    }

    if let Some(search) = &filter.search {
        let q = search.trim();
        if !q.is_empty() {
            let (fts_match, short_terms) = build_fts_query(q);
            if let Some(fts_expr) = fts_match {
                sql.push_str(
                    " AND a.rowid IN (SELECT rowid FROM feed_articles_fts WHERE feed_articles_fts MATCH ?)",
                );
                param_values.push(Box::new(fts_expr));
            }
            for term in short_terms {
                sql.push_str(
                    " AND (a.title LIKE ? OR COALESCE(a.author, '') LIKE ? OR a.summary LIKE ? OR a.plain_text LIKE ?)",
                );
                let pattern = format!("%{term}%");
                param_values.push(Box::new(pattern.clone()));
                param_values.push(Box::new(pattern.clone()));
                param_values.push(Box::new(pattern.clone()));
                param_values.push(Box::new(pattern));
            }
        }
    }

    if smart {
        sql.push_str(" ORDER BY seamind_feed_rank(a.published_at, a.read_status = 'unread',
            a.audio_url IS NOT NULL OR a.image_url IS NOT NULL, c.pinned,
            a.dedupe_hash != '' AND EXISTS(SELECT 1 FROM feed_articles d
                WHERE d.dedupe_hash = a.dedupe_hash AND d.channel_id != a.channel_id AND d.hidden = 0),
            COALESCE(src.engaged, 0), COALESCE(src.total, 0), a.title, a.summary) DESC,
            a.published_at DESC, a.id ASC");
    } else if filter.sort_order.as_deref() == Some("oldest") {
        sql.push_str(" ORDER BY a.published_at ASC, a.created_at ASC, a.id ASC");
    } else {
        sql.push_str(" ORDER BY a.published_at DESC, a.created_at DESC, a.id DESC");
    }

    let limit = filter.limit.unwrap_or(80).clamp(1, 500);
    sql.push_str(&format!(" LIMIT {limit}"));

    if let Some(offset) = filter.offset {
        sql.push_str(&format!(" OFFSET {offset}"));
    }

    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("准备文章查询失败：{e}"))?;

    let params_slice: Vec<&dyn rusqlite::ToSql> = param_values.iter().map(|p| p.as_ref()).collect();

    let iter = stmt
        .query_map(params_slice.as_slice(), map_row_to_article)
        .map_err(|e| format!("执行文章查询失败：{e}"))?;

    let mut articles = Vec::new();
    for item in iter {
        articles.push(item.map_err(|e| format!("解析文章行失败：{e}"))?);
    }
    Ok(articles)
}

pub fn get_article(conn: &Connection, id: &str) -> Result<Option<FeedArticle>, String> {
    conn.query_row(
        "SELECT a.id, a.channel_id, c.title as channel_title, a.guid, a.title, a.author, a.url,
                a.content, a.summary, a.published_at, a.read_status, a.starred, a.reading_time_min, a.created_at,
                a.audio_url, a.audio_type, a.audio_duration, a.image_url, (a.feed_content IS NOT NULL) as has_full_content
         FROM feed_articles a
         JOIN feed_channels c ON a.channel_id = c.id
         WHERE a.id = ?1",
        params![id],
        map_row_to_article,
    )
    .optional()
    .map_err(|e| format!("获取单篇文章失败：{e}"))
}

pub fn set_article_read_status(
    conn: &Connection,
    id: &str,
    read_status: &str,
) -> Result<(), String> {
    conn.execute(
        "UPDATE feed_articles SET read_status = ?1 WHERE id = ?2",
        params![read_status, id],
    )
    .map_err(|e| format!("更新文章已读状态失败：{e}"))?;
    Ok(())
}

pub fn set_article_starred(conn: &Connection, id: &str, starred: bool) -> Result<(), String> {
    conn.execute(
        "UPDATE feed_articles SET starred = ?1, engaged = CASE WHEN ?1 = 1 THEN 1 ELSE engaged END WHERE id = ?2",
        params![if starred { 1 } else { 0 }, id],
    )
    .map_err(|e| format!("更新文章收藏状态失败：{e}"))?;
    Ok(())
}

pub fn mark_all_read(
    conn: &Connection,
    channel_id: Option<&str>,
    category: Option<&str>,
) -> Result<(), String> {
    if let Some(ch_id) = channel_id {
        conn.execute(
            "UPDATE feed_articles SET read_status = 'read' WHERE channel_id = ?1 AND read_status != 'read'",
            params![ch_id],
        )
        .map_err(|e| format!("标记订阅源全部已读失败：{e}"))?;
    } else if let Some(cat) = category {
        conn.execute(
            "UPDATE feed_articles SET read_status = 'read'
             WHERE read_status != 'read'
               AND channel_id IN (SELECT id FROM feed_channels WHERE category = ?1)",
            params![cat],
        )
        .map_err(|e| format!("标记分类全部已读失败：{e}"))?;
    } else {
        conn.execute(
            "UPDATE feed_articles SET read_status = 'read' WHERE read_status != 'read'",
            [],
        )
        .map_err(|e| format!("标记所有文章已读失败：{e}"))?;
    }
    Ok(())
}

pub fn get_feed_overview(conn: &Connection) -> Result<FeedOverview, String> {
    // 1. 单次聚合全局统计，同时分离文档与播客音频计数。
    let (
        total_articles,
        total_unread,
        total_starred,
        total_audios,
        total_audio_unread,
        total_audio_starred,
    ): (usize, usize, usize, usize, usize, usize) = conn
        .query_row(
            "SELECT COUNT(*),
                    COALESCE(SUM(CASE WHEN read_status = 'unread' THEN 1 ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN starred = 1 THEN 1 ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN audio_url IS NOT NULL AND trim(audio_url) != '' THEN 1 ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN audio_url IS NOT NULL AND trim(audio_url) != '' AND read_status = 'unread' THEN 1 ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN audio_url IS NOT NULL AND trim(audio_url) != '' AND starred = 1 THEN 1 ELSE 0 END), 0)
             FROM feed_articles
             WHERE hidden = 0",
            [],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            },
        )
        .unwrap_or((0, 0, 0, 0, 0, 0));

    // 2. 单次 GROUP BY 聚合所有频道计数，消除 N+1 SQL 查询。
    let mut channel_stats_map: HashMap<String, (usize, usize, usize, usize)> = HashMap::new();
    {
        let mut stats_stmt = conn
            .prepare_cached(
                "SELECT channel_id,
                        COUNT(*),
                        COALESCE(SUM(CASE WHEN read_status = 'unread' THEN 1 ELSE 0 END), 0),
                        COALESCE(SUM(CASE WHEN audio_url IS NOT NULL AND trim(audio_url) != '' THEN 1 ELSE 0 END), 0),
                        COALESCE(SUM(CASE WHEN audio_url IS NOT NULL AND trim(audio_url) != '' AND read_status = 'unread' THEN 1 ELSE 0 END), 0)
                 FROM feed_articles
                 WHERE hidden = 0
                 GROUP BY channel_id",
            )
            .map_err(|e| format!("聚合订阅源文章计数失败：{e}"))?;
        let rows = stats_stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, usize>(1)?,
                    r.get::<_, usize>(2)?,
                    r.get::<_, usize>(3)?,
                    r.get::<_, usize>(4)?,
                ))
            })
            .map_err(|e| format!("遍历订阅源文章计数失败：{e}"))?;
        for row in rows {
            let (ch_id, total, unread, audio, audio_unread) =
                row.map_err(|e| format!("解析订阅源计数失败：{e}"))?;
            channel_stats_map.insert(ch_id, (total, unread, audio, audio_unread));
        }
    }

    let channels_raw = list_channels(conn)?;
    let mut channels = Vec::with_capacity(channels_raw.len());
    let mut cat_agg: HashMap<String, (usize, usize, usize, usize)> = HashMap::new();

    for ch in channels_raw {
        let (total, unread, audio, audio_unread) = channel_stats_map
            .get(&ch.id)
            .copied()
            .unwrap_or((0, 0, 0, 0));
        let cat_key = ch.category.to_lowercase();
        let entry = cat_agg.entry(cat_key).or_insert((0, 0, 0, 0));
        entry.0 += 1;
        entry.1 += unread;
        entry.2 += audio;
        entry.3 += audio_unread;
        channels.push(FeedChannelWithStats {
            channel: ch,
            unread_count: unread,
            total_count: total,
            audio_count: audio,
            audio_unread_count: audio_unread,
        });
    }

    // 3. 读取分类元数据并在内存中直接拼装计数，避免三表 LEFT JOIN 全表扫描。
    let mut cat_stmt = conn
        .prepare_cached(
            "SELECT name, color
             FROM feed_categories
             ORDER BY sort_order ASC, name COLLATE NOCASE ASC",
        )
        .map_err(|e| format!("统计分类数据失败：{e}"))?;

    let cat_iter = cat_stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(|e| format!("遍历分类数据失败：{e}"))?;

    let mut categories = Vec::new();
    for c in cat_iter {
        let (name, color) = c.map_err(|e| format!("解析分类行失败：{e}"))?;
        let (channel_count, unread_count, audio_count, audio_unread_count) = cat_agg
            .get(&name.to_lowercase())
            .copied()
            .unwrap_or((0, 0, 0, 0));
        categories.push(CategoryStats {
            name,
            color,
            unread_count,
            channel_count,
            audio_count,
            audio_unread_count,
        });
    }

    Ok(FeedOverview {
        total_unread,
        total_articles,
        total_starred,
        total_audios,
        total_audio_unread,
        total_audio_starred,
        channels,
        categories,
    })
}

fn map_row_to_channel(row: &rusqlite::Row) -> rusqlite::Result<FeedChannel> {
    let pinned_int: i64 = row.get(14)?;
    let always_full_int: i64 = row.get(18)?;
    Ok(FeedChannel {
        id: row.get(0)?,
        url: row.get(1)?,
        title: row.get(2)?,
        description: row.get(3)?,
        site_url: row.get(4)?,
        category: row.get(5)?,
        icon: row.get(6)?,
        sync_status: row.get(7)?,
        error_message: row.get(8)?,
        last_sync_at: row.get(9)?,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
        etag: row.get(12)?,
        last_modified: row.get(13)?,
        pinned: pinned_int != 0,
        pinned_at: row.get(15)?,
        keep_limit: row.get(16)?,
        pruned_before: row.get(17)?,
        always_load_full: always_full_int != 0,
        sort_order: row.get(19)?,
    })
}

pub(crate) fn map_row_to_article(row: &rusqlite::Row) -> rusqlite::Result<FeedArticle> {
    let starred_int: i64 = row.get(11)?;
    let has_full: i64 = row.get(18).unwrap_or(0);
    Ok(FeedArticle {
        id: row.get(0)?,
        channel_id: row.get(1)?,
        channel_title: row.get(2)?,
        guid: row.get(3)?,
        title: row.get(4)?,
        author: row.get(5)?,
        url: row.get(6)?,
        content: row.get(7)?,
        summary: row.get(8)?,
        published_at: row.get(9)?,
        read_status: row.get(10)?,
        starred: starred_int != 0,
        reading_time_min: row.get(12)?,
        created_at: row.get(13)?,
        audio_url: row.get(14)?,
        audio_type: row.get(15)?,
        audio_duration: row.get(16)?,
        image_url: row.get(17)?,
        has_full_content: has_full != 0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_article(guid: &str, title: &str, url: &str, content: &str, pub_at: i64) -> ArticleInput {
        ArticleInput {
            guid: guid.to_string(),
            title: title.to_string(),
            author: Some("Author A".to_string()),
            url: url.to_string(),
            content: content.to_string(),
            summary: strip_html_to_plain(content),
            published_at: pub_at,
            has_explicit_published_at: true,
            reading_time_min: 2,
            audio_url: None,
            audio_type: None,
            audio_duration: None,
            image_url: None,
            dedupe_hash: String::new(),
            plain_text: String::new(),
        }
    }

    #[test]
    fn test_in_memory_store_lifecycle() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema_in_memory(&conn).unwrap();

        let ch = upsert_channel(
            &conn,
            &ChannelInput {
                id: None,
                url: "https://example.com/rss.xml".to_string(),
                title: "Example Feed".to_string(),
                description: Some("Description".to_string()),
                site_url: Some("https://example.com".to_string()),
                category: Some("Tech".to_string()),
            },
            100,
        )
        .unwrap();

        assert_eq!(ch.title, "Example Feed");
        assert_eq!(ch.category, "Tech");

        // Editing title/category must preserve existing description & site_url
        let updated_ch = upsert_channel(
            &conn,
            &ChannelInput {
                id: Some(ch.id.clone()),
                url: String::new(),
                title: "Renamed Feed".to_string(),
                description: None,
                site_url: None,
                category: Some("Tech".to_string()),
            },
            105,
        )
        .unwrap();
        assert_eq!(updated_ch.title, "Renamed Feed");
        assert_eq!(updated_ch.description.as_deref(), Some("Description"));
        assert_eq!(updated_ch.site_url.as_deref(), Some("https://example.com"));

        let mut second = sample_article(
            "guid-2",
            "Second Article 大模型前沿",
            "https://example.com/art-2?utm_source=twitter",
            "<p class=\"secret-tag\">Content 2 量化策略解析</p>",
            105,
        );
        second.audio_url = Some("https://example.com/art-2.mp3".to_string());
        second.audio_type = Some("audio/mpeg".to_string());
        second.audio_duration = Some(180);

        let inserted = upsert_articles(
            &conn,
            &ch.id,
            &[
                sample_article(
                    "guid-1",
                    "First Article",
                    "https://example.com/art-1",
                    "<p>Content 1 Rust async runtime</p>",
                    100,
                ),
                second,
            ],
            110,
        )
        .unwrap();

        assert_eq!(inserted, 2);

        let overview = get_feed_overview(&conn).unwrap();
        assert_eq!(overview.total_articles, 2);
        assert_eq!(overview.total_unread, 2);
        assert_eq!(overview.total_audios, 1);
        assert_eq!(overview.total_audio_unread, 1);
        assert_eq!(overview.total_audio_starred, 0);
        assert_eq!(overview.channels[0].audio_unread_count, 1);
        assert_eq!(overview.categories.len(), 1);
        assert_eq!(overview.categories[0].name, "Tech");
        assert_eq!(overview.categories[0].audio_unread_count, 1);

        let docs_only = list_articles(
            &conn,
            &ArticleFilter {
                has_audio: Some(false),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(docs_only.len(), 1);
        assert_eq!(docs_only[0].guid, "guid-1");

        let audio_only = list_articles(
            &conn,
            &ArticleFilter {
                has_audio: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(audio_only.len(), 1);
        assert_eq!(audio_only[0].guid, "guid-2");

        // Lightweight list omits content when include_content = false
        let light_list = list_articles(
            &conn,
            &ArticleFilter {
                include_content: Some(false),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(light_list.len(), 2);
        assert!(light_list[0].content.is_empty());

        // Full FTS5 trigram search (3+ chars CJK & English) + 2-char CJK fallback + zero HTML tag match
        let fts_en = list_articles(
            &conn,
            &ArticleFilter {
                search: Some("async".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(fts_en.len(), 1);
        assert_eq!(fts_en[0].guid, "guid-1");

        let fts_cjk3 = list_articles(
            &conn,
            &ArticleFilter {
                search: Some("大模型".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(fts_cjk3.len(), 1);
        assert_eq!(fts_cjk3[0].guid, "guid-2");

        let cjk2 = list_articles(
            &conn,
            &ArticleFilter {
                search: Some("量化".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(cjk2.len(), 1);
        assert_eq!(cjk2[0].guid, "guid-2");

        let html_attr_noise = list_articles(
            &conn,
            &ArticleFilter {
                search: Some("secret-tag".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(
            html_attr_noise.is_empty(),
            "FTS5 search must not match raw HTML attribute names"
        );

        let list = list_articles(&conn, &ArticleFilter::default()).unwrap();
        set_article_read_status(&conn, &list[0].id, "read").unwrap();

        let audio_list = list_articles(
            &conn,
            &ArticleFilter {
                has_audio: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(audio_list.len(), 1);
        assert_eq!(
            audio_list[0].audio_url.as_deref(),
            Some("https://example.com/art-2.mp3")
        );

        let overview2 = get_feed_overview(&conn).unwrap();
        assert_eq!(overview2.total_unread, 1);

        mark_all_read(&conn, None, None).unwrap();
        let overview3 = get_feed_overview(&conn).unwrap();
        assert_eq!(overview3.total_unread, 0);
    }

    #[test]
    fn undated_articles_keep_original_timestamp_and_dedupe_collapses_syndicated_copies() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema_in_memory(&conn).unwrap();

        let ch1 = upsert_channel(
            &conn,
            &ChannelInput {
                id: None,
                url: "https://a.example.com/rss".to_string(),
                title: "Feed A".to_string(),
                description: None,
                site_url: None,
                category: Some("News".to_string()),
            },
            1000,
        )
        .unwrap();
        let ch2 = upsert_channel(
            &conn,
            &ChannelInput {
                id: None,
                url: "https://b.example.com/rss".to_string(),
                title: "Feed B".to_string(),
                description: None,
                site_url: None,
                category: Some("News".to_string()),
            },
            1000,
        )
        .unwrap();

        let mut undated = sample_article(
            "no-date-1",
            "Breaking Story",
            "https://news.example.com/story?utm_source=rss&fbclid=xyz",
            "<p>Same syndicated story</p>",
            1000,
        );
        undated.has_explicit_published_at = false;
        upsert_articles(&conn, &ch1.id, &[undated.clone()], 1000).unwrap();

        // Re-refreshing much later with no explicit date must NOT bump published_at
        undated.published_at = 9999;
        upsert_articles(&conn, &ch1.id, &[undated], 9999).unwrap();

        let articles_ch1 = list_articles(
            &conn,
            &ArticleFilter {
                channel_id: Some(ch1.id.clone()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(articles_ch1[0].published_at, 1000);

        // Second channel syndicates same story with different tracking params
        let dup = sample_article(
            "dup-guid",
            "Breaking Story",
            "https://news.example.com/story/?ref=home#top",
            "<p>Same syndicated story</p>",
            1005,
        );
        upsert_articles(&conn, &ch2.id, &[dup], 1005).unwrap();

        let all = list_articles(&conn, &ArticleFilter::default()).unwrap();
        assert_eq!(all.len(), 2);

        let deduped = list_articles(
            &conn,
            &ArticleFilter {
                dedupe: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(deduped.len(), 1);
    }

    #[test]
    fn test_open_and_seed_on_disk() {
        let db_path = std::env::temp_dir().join(format!("test_feed_{}.sqlite3", Uuid::new_v4()));
        let conn = open(&db_path).unwrap();
        let overview = get_feed_overview(&conn).unwrap();
        assert!(
            !overview.channels.is_empty(),
            "channels should be auto-seeded"
        );
        assert!(
            !overview.categories.is_empty(),
            "categories should be auto-seeded"
        );

        // Reopening should succeed
        drop(conn);
        let conn2 = open(&db_path).unwrap();
        let overview2 = get_feed_overview(&conn2).unwrap();
        assert_eq!(overview2.channels.len(), overview.channels.len());
        conn2.execute("DELETE FROM feed_channels", []).unwrap();
        drop(conn2);
        let conn3 = open(&db_path).unwrap();
        assert!(get_feed_overview(&conn3).unwrap().channels.is_empty());
        drop(conn3);
        let _ = std::fs::remove_file(&db_path);
    }

    #[test]
    fn upgrades_legacy_articles_and_records_schema_version() {
        let db_path = std::env::temp_dir().join(format!("legacy_feed_{}.sqlite3", Uuid::new_v4()));
        let legacy = Connection::open(&db_path).unwrap();
        legacy
            .execute_batch(
                "CREATE TABLE feed_articles (
                id TEXT PRIMARY KEY, channel_id TEXT, guid TEXT, title TEXT, author TEXT,
                url TEXT, content TEXT, summary TEXT, published_at INTEGER,
                read_status TEXT, starred INTEGER, reading_time_min INTEGER, created_at INTEGER
             );",
            )
            .unwrap();
        legacy.execute_batch(SCHEMA).unwrap();
        legacy
            .execute_batch(
                "INSERT INTO feed_channels (id, url, title, created_at, updated_at)
                    VALUES ('source', 'https://example.com/feed', 'Legacy RSS', 1, 1);
                 INSERT INTO feed_articles (id, channel_id, guid, title, url, content, summary,
                                            published_at, read_status, starred, reading_time_min, created_at)
                    VALUES ('legacy', 'source', 'guid', 'Historical title', 'https://example.com/legacy',
                            '<p>离岸风电阅读笔记</p>', 'Archived summary', 1, 'read', 1, 1, 1);",
            )
            .unwrap();
        drop(legacy);

        let conn = open(&db_path).unwrap();
        let version: i64 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION);
        let mut stmt = conn.prepare("PRAGMA table_info(feed_articles)").unwrap();
        let columns = stmt
            .query_map([], |row| row.get::<_, String>(1))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        for column in [
            "audio_url",
            "audio_type",
            "audio_duration",
            "image_url",
            "dedupe_hash",
            "feed_content",
            "hidden",
            "engaged",
            "plain_text",
        ] {
            assert!(columns.iter().any(|name| name == column));
        }
        drop(stmt);
        let article = get_article(&conn, "legacy").unwrap().unwrap();
        assert_eq!(article.content, "<p>离岸风电阅读笔记</p>");
        assert_eq!(article.read_status, "read");
        assert!(article.starred);
        let contains = |term: &str| -> bool {
            conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM feed_articles_fts WHERE feed_articles_fts MATCH ?1)",
                [term],
                |row| row.get(0),
            )
            .unwrap()
        };
        assert!(contains("离岸风电"));
        conn.execute(
            "UPDATE feed_articles SET plain_text = 'new test term' WHERE id = 'legacy'",
            [],
        )
        .unwrap();
        assert!(!contains("离岸风电"));
        assert!(contains("new"));
        conn.execute("DELETE FROM feed_articles WHERE id = 'legacy'", [])
            .unwrap();
        assert!(!contains("new"));
        drop(conn);
        assert!(open(&db_path).is_ok());
        std::fs::remove_file(db_path).unwrap();
    }

    #[test]
    fn full_content_backup_revert_and_pruned_before_watermark_work() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema_in_memory(&conn).unwrap();

        let ch = upsert_channel(
            &conn,
            &ChannelInput {
                id: None,
                url: "https://keep.example.com/rss".to_string(),
                title: "Keep Feed".to_string(),
                description: None,
                site_url: None,
                category: Some("Tech".to_string()),
            },
            1000,
        )
        .unwrap();

        upsert_articles(
            &conn,
            &ch.id,
            &[
                sample_article("g1", "Old Read", "https://keep.example.com/1", "<p>Teaser 1</p>", 100),
                sample_article("g2", "Old Starred", "https://keep.example.com/2", "<p>Teaser 2</p>", 110),
                sample_article("g3", "Recent", "https://keep.example.com/3", "<p>Teaser 3</p>", 900_000),
            ],
            1000,
        )
        .unwrap();

        let all = list_articles(&conn, &ArticleFilter::default()).unwrap();
        let g1 = all.iter().find(|a| a.guid == "g1").unwrap();
        let g2 = all.iter().find(|a| a.guid == "g2").unwrap();
        let g3 = all.iter().find(|a| a.guid == "g3").unwrap();

        // Save full content on g3, verify backup + revert
        let full = save_article_full_content(
            &conn,
            &g3.id,
            "<article><p>Much longer full extracted article content.</p></article>",
            "Much longer full extracted article content.",
            5,
        )
        .unwrap();
        assert!(full.has_full_content);
        assert!(full.content.contains("Much longer full"));

        let reverted = revert_article_full_content(&conn, &g3.id).unwrap();
        assert!(!reverted.has_full_content);
        assert_eq!(reverted.content, "<p>Teaser 3</p>");

        // Mark g1 & g2 read, star g2, prune > 7 days old at now = 1_000_000
        set_article_read_status(&conn, &g1.id, "read").unwrap();
        set_article_read_status(&conn, &g2.id, "read").unwrap();
        set_article_starred(&conn, &g2.id, true).unwrap();

        let pruned = prune_old_read_articles(&conn, 7, 1_000_000).unwrap();
        assert_eq!(pruned.len(), 1);
        assert_eq!(pruned[0].0, g1.id);

        // Re-inserting g1 (published_at = 100 < pruned_before) must be skipped!
        let re_inserted = upsert_articles(
            &conn,
            &ch.id,
            &[sample_article(
                "g1",
                "Old Read",
                "https://keep.example.com/1",
                "<p>Teaser 1</p>",
                100,
            )],
            1_000_050,
        )
        .unwrap();
        assert_eq!(re_inserted, 0);

        // Starred g2 and recent g3 must remain intact
        let remaining = list_articles(&conn, &ArticleFilter::default()).unwrap();
        assert_eq!(remaining.len(), 2);
    }
}

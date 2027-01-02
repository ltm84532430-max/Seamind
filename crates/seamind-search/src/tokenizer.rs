//! CJK Bigram + Latin Word Hybrid Tokenizer for SQLite FTS5.
//!
//! SQLite's built-in `unicode61` tokenizer treats contiguous Chinese/Japanese/Korean runs
//! as a single huge token. Pre-expanding CJK runs into overlapping bigrams (+ unigrams for
//! 1-char queries) alongside normalized Latin alphanumeric tokens yields instant, exact
//! CJK + English BM25 search with zero external tokenizer dependencies.

fn is_cjk(c: char) -> bool {
    matches!(
        c as u32,
        0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0xF900..=0xFAFF | 0x3040..=0x30FF | 0xAC00..=0xD7AF
    )
}

/// Converts arbitrary mixed CJK + Latin text into a space-delimited FTS5 token stream.
pub fn tokenize_for_fts(text: &str) -> String {
    let mut tokens: Vec<String> = Vec::with_capacity(text.len() / 2 + 8);
    let mut latin = String::new();
    let mut cjk_run: Vec<char> = Vec::new();

    let flush_latin = |buf: &mut String, out: &mut Vec<String>| {
        if !buf.is_empty() {
            out.push(buf.to_ascii_lowercase());
            buf.clear();
        }
    };

    let flush_cjk = |run: &mut Vec<char>, out: &mut Vec<String>| {
        if run.is_empty() {
            return;
        }
        if run.len() == 1 {
            out.push(run[0].to_string());
        } else {
            for w in run.windows(2) {
                let mut bg = String::with_capacity(8);
                bg.push(w[0]);
                bg.push(w[1]);
                out.push(bg);
            }
        }
        run.clear();
    };

    for ch in text.chars() {
        if is_cjk(ch) {
            flush_latin(&mut latin, &mut tokens);
            cjk_run.push(ch);
        } else if ch.is_ascii_alphanumeric() || ch == '_' {
            flush_cjk(&mut cjk_run, &mut tokens);
            latin.push(ch);
        } else {
            flush_latin(&mut latin, &mut tokens);
            flush_cjk(&mut cjk_run, &mut tokens);
        }
    }
    flush_latin(&mut latin, &mut tokens);
    flush_cjk(&mut cjk_run, &mut tokens);
    tokens.join(" ")
}

/// Converts a user search phrase into a safe FTS5 `MATCH` expression (escapes special chars).
pub fn build_fts_match_query(raw_query: &str) -> Option<String> {
    let tokenized = tokenize_for_fts(raw_query);
    let parts: Vec<String> = tokenized
        .split_whitespace()
        .filter(|t| !t.is_empty())
        .map(|term| {
            let safe = term.replace('"', "");
            if safe.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') && safe.len() >= 2 {
                format!("\"{safe}\"*")
            } else {
                format!("\"{safe}\"")
            }
        })
        .collect();
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(" AND "))
    }
}

/// Extracts a clean human-readable snippet around the first occurrence of the user query.
pub fn extract_excerpt(body: &str, raw_query: &str, max_chars: usize) -> String {
    let clean: String = body.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.is_empty() {
        return String::new();
    }
    let lower_body = clean.to_lowercase();
    let lower_query = raw_query.trim().to_lowercase();
    let first_word = lower_query.split_whitespace().next().unwrap_or("");

    let byte_hit = if !lower_query.is_empty() {
        lower_body
            .find(&lower_query)
            .or_else(|| (!first_word.is_empty()).then(|| lower_body.find(first_word)).flatten())
    } else {
        None
    };

    let chars: Vec<char> = clean.chars().collect();
    let hit_char = byte_hit
        .map(|b| clean[..b.min(clean.len())].chars().count())
        .unwrap_or(0);
    let start = hit_char.saturating_sub(36);
    let end = (start + max_chars).min(chars.len());
    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    for &c in &chars[start..end] {
        out.push(c);
    }
    if end < chars.len() {
        out.push('…');
    }
    out
}

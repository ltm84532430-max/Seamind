use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

use pulldown_latex::{config::DisplayMode, push_mathml, Parser, RenderConfig, Storage};
use regex::Regex;
use roxmltree::{Document, Node};

use super::{escape_xml, normalize_document_char};

pub(super) fn sanitize_table_html(raw: &str) -> String {
    static SANITIZER: OnceLock<ammonia::Builder<'static>> = OnceLock::new();
    let sanitizer = SANITIZER.get_or_init(|| {
        let mut builder = ammonia::Builder::default();
        builder
            .tags(HashSet::from([
                "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "br", "sup",
                "sub", "strong", "b", "em", "i", "u",
            ]))
            .tag_attributes(HashMap::from([
                ("td", HashSet::from(["rowspan", "colspan"])),
                ("th", HashSet::from(["rowspan", "colspan", "scope"])),
            ]))
            .generic_attributes(HashSet::new())
            .link_rel(None)
            .add_clean_content_tags(&["iframe", "object", "embed", "template"])
            .attribute_filter(|_, name, value| match name {
                "rowspan" | "colspan" => value
                    .parse::<usize>()
                    .ok()
                    .filter(|span| (1..=999).contains(span))
                    .map(|span| span.to_string().into()),
                "scope" if matches!(value, "row" | "col" | "rowgroup" | "colgroup") => {
                    Some(value.into())
                }
                _ => None,
            });
        builder
    });
    let source: String = raw.chars().map(normalize_document_char).collect();
    sanitizer
        .clean(&source)
        .to_string()
        .trim()
        .replace("<br>", "<br/>")
        .replace("&nbsp;", "&#160;")
}

fn cells<'a, 'input>(row: Node<'a, 'input>) -> impl Iterator<Item = Node<'a, 'input>> + Clone {
    row.children()
        .filter(|node| node.has_tag_name("td") || node.has_tag_name("th"))
}

fn cell_span(cell: Node<'_, '_>, name: &str) -> usize {
    cell.attribute(name)
        .and_then(|value| value.parse().ok())
        .unwrap_or(1)
}

fn cell_text(cell: Node<'_, '_>) -> String {
    cell.descendants()
        .filter(Node::is_text)
        .filter_map(|node| node.text())
        .collect()
}

fn numeric_token(token: &str) -> bool {
    token
        .trim_end_matches('%')
        .replace('−', "-")
        .parse::<f64>()
        .is_ok_and(f64::is_finite)
}

pub(super) fn table_needs_review(html: &str) -> bool {
    let Ok(document) = Document::parse(html) else {
        return true;
    };
    let table = document.root_element();
    if !table.has_tag_name("table")
        || table
            .descendants()
            .filter(|node| node.has_tag_name("table"))
            .count()
            != 1
    {
        return true;
    }
    let rows: Vec<_> = table
        .descendants()
        .filter(|node| node.has_tag_name("tr"))
        .collect();
    if rows.is_empty() {
        return true;
    }
    let mut grid = vec![Vec::<bool>::new(); rows.len()];
    for (index, row) in rows.iter().enumerate() {
        let mut left = 0;
        for cell in cells(*row) {
            while grid[index].get(left) == Some(&true) {
                left += 1;
            }
            let right = left + cell_span(cell, "colspan");
            let bottom = index + cell_span(cell, "rowspan");
            if bottom > rows.len() || right > 512 {
                return true;
            }
            for line in &mut grid[index..bottom] {
                if line.len() < right {
                    line.resize(right, false);
                }
                if line[left..right].iter().any(|occupied| *occupied) {
                    return true;
                }
                line[left..right].fill(true);
            }
            left = right;
            // A merged numeric cell can hide distinct values even in a rectangular table.
            if cell_span(cell, "colspan") > 1 {
                let text = cell_text(cell);
                let mut tokens = text.split_whitespace();
                if tokens.clone().count() >= 3 && tokens.all(numeric_token) {
                    return true;
                }
            }
        }
    }
    if grid
        .iter()
        .any(|line| line.len() != grid[0].len() || line.contains(&false))
    {
        return true;
    }
    let header: Vec<_> = cells(rows[0]).map(cell_text).collect();
    let fragments = header
        .iter()
        .filter(|text| {
            let text = text.trim();
            (1..=4).contains(&text.len()) && text.bytes().all(|byte| byte.is_ascii_alphabetic())
        })
        .count();
    // An unmerged title row with several short word fragments above a second header.
    rows.get(1).is_some_and(|second| {
        header.len() >= 8
            && fragments >= 2
            && cells(rows[0]).all(|cell| cell_span(cell, "colspan") == 1)
            && header.iter().filter(|text| text.trim().is_empty()).count() >= 2
            && cells(*second).next().is_some_and(|cell| {
                let first = cell_text(cell);
                matches!(
                    first.trim().to_ascii_lowercase().as_str(),
                    "ticker" | "symbol" | "parameter" | "variable"
                )
            })
    })
}

pub(super) fn table_to_markdown(html: &str) -> Option<String> {
    let document = Document::parse(html).ok()?;
    let table = document.root_element();
    if table
        .children()
        .any(|node| node.has_tag_name("caption") || node.has_tag_name("tfoot"))
    {
        return None;
    }
    let mut rows = table.descendants().filter(|node| node.has_tag_name("tr"));
    let first = rows.next()?;
    let headings = cells(first);
    if !headings.clone().all(|cell| cell.has_tag_name("th")) || headings.clone().count() == 0 {
        return None;
    }
    let mut output = String::new();
    for (index, row) in std::iter::once(first).chain(rows).enumerate() {
        let count = cells(row).count();
        if count != headings.clone().count() {
            return None;
        }
        output.push('|');
        for cell in cells(row) {
            if cell.attributes().len() > 0 || cell.descendants().any(|node| node.has_tag_name("br"))
            {
                return None;
            }
            let value: String = cell.children().map(|child| &html[child.range()]).collect();
            if value.contains(['|', '\n', '\r']) {
                return None;
            }
            output.push_str(&format!(" {} |", value.trim()));
        }
        output.push('\n');
        if index == 0 {
            output.push('|');
            for _ in 0..count {
                output.push_str(" --- |");
            }
            output.push('\n');
        }
    }
    Some(output)
}

pub(super) fn mathml(latex: &str, block: bool) -> Option<String> {
    static EQUATION_NUMBER: OnceLock<Regex> = OnceLock::new();
    let latex = latex.trim();
    if latex.is_empty() || latex.len() > 24_000 {
        return None;
    }
    let tag = block
        .then(|| {
            EQUATION_NUMBER
                .get_or_init(|| Regex::new(r"\\tag(\*)?\s*\{([^{}\n]{1,80})\}\s*$").unwrap())
                .captures(latex)
        })
        .flatten();
    let formula = tag
        .as_ref()
        .and_then(|tag| tag.get(0))
        .map_or(latex, |tag| latex[..tag.start()].trim_end());
    let storage = Storage::new();
    let config = RenderConfig {
        display_mode: if block {
            DisplayMode::Block
        } else {
            DisplayMode::Inline
        },
        xml: true,
        ..RenderConfig::default()
    };
    let mut output = String::new();
    push_mathml(&mut output, Parser::new(formula, &storage), config).ok()?;
    let output = output
        .replace("&amp;nbsp;", "&#160;")
        .replace("&nbsp;", "&#160;")
        .replace("><</mo>", ">&lt;</mo>")
        .replace(">&</mo>", ">&amp;</mo>");
    let doc = Document::parse(&output).ok()?;
    if doc.descendants().any(|node| {
        node.is_element()
            && (node.tag_name().namespace() != Some("http://www.w3.org/1998/Math/MathML")
                || matches!(
                    node.tag_name().name(),
                    "merror" | "maction" | "annotation-xml" | "script"
                )
                || node
                    .attributes()
                    .any(|attr| attr.name().starts_with("on") || attr.name() == "href"))
    }) {
        return None;
    }
    let mut edits = Vec::new();
    for row in doc.descendants().filter(|node| node.has_tag_name("mrow")) {
        // The MathML Core renderer uses these as global attributes. EPUB 3.3's
        // MathML 3 content model expects them on an mstyle wrapper.
        let (style, rest): (Vec<_>, Vec<_>) = row
            .attributes()
            .partition(|attr| matches!(attr.name(), "displaystyle" | "scriptlevel"));
        if style.is_empty() {
            continue;
        }
        let attributes = |items: Vec<roxmltree::Attribute<'_, '_>>| {
            items
                .iter()
                .map(|attr| format!(" {}=\"{}\"", attr.name(), escape_xml(attr.value())))
                .collect::<String>()
        };
        let range = row.range();
        let begin = range.start + output[range.start..range.end].find('>')? + 1;
        if output[range.start..begin].ends_with("/>") {
            edits.push((
                range,
                format!(
                    "<mstyle{}><mrow{}/></mstyle>",
                    attributes(style),
                    attributes(rest)
                ),
            ));
        } else {
            edits.push((range.end..range.end, "</mstyle>".to_owned()));
            edits.push((
                range.start..begin,
                format!("<mstyle{}><mrow{}>", attributes(style), attributes(rest)),
            ));
        }
    }
    let mut output = output;
    edits.sort_by_key(|(range, _)| std::cmp::Reverse((range.start, range.end)));
    for (range, replacement) in edits {
        output.replace_range(range, &replacement);
    }
    if let Some(tag) = tag {
        let number = escape_xml(tag.get(2)?.as_str().trim());
        let label = if tag.get(1).is_some() {
            number
        } else {
            format!("({number})")
        };
        output.push_str(&format!(
            "<span class=\"paper-equation-label\">{label}</span>"
        ));
    }
    Some(output)
}

pub(super) fn inline_xhtml(source: &str) -> String {
    static TOKENS: OnceLock<Regex> = OnceLock::new();
    let tokens = TOKENS.get_or_init(|| {
        Regex::new(r"(?s)\$\$(.+?)\$\$|\\\[(.+?)\\\]|\\\((.+?)\\\)|\$([^\s$](?:[^$\n]*?[^\s$])?)\$|<(/?)(sup|sub|strong|b|em|i|u)>|<br\s*/?>")
            .expect("paper inline token pattern")
    });
    let mut cursor = 0;
    let mut output = String::new();
    let mut tags = Vec::new();
    for captures in tokens.captures_iter(source) {
        let token = captures.get(0).expect("complete match");
        let escaped = source[..token.start()]
            .bytes()
            .rev()
            .take_while(|byte| *byte == b'\\')
            .count()
            % 2
            == 1;
        let currency = captures.get(4).is_some()
            && source
                .as_bytes()
                .get(token.end())
                .is_some_and(u8::is_ascii_digit);
        if escaped || currency {
            continue;
        }
        output.push_str(&escape_xml(&source[cursor..token.start()]));
        if let Some(group) =
            (1..=4).find_map(|index| captures.get(index).map(|value| (index, value)))
        {
            if let Some(markup) = mathml(group.1.as_str(), group.0 <= 2) {
                output.push_str(&markup);
            } else {
                output.push_str(&format!(
                    "<code class=\"math-source\">{}</code>",
                    escape_xml(group.1.as_str())
                ));
            }
        } else if let Some(tag) = captures.get(6) {
            let tag = tag.as_str();
            if captures
                .get(5)
                .is_some_and(|slash| slash.as_str().is_empty())
            {
                tags.push(tag);
                output.push_str(token.as_str());
            } else if tags.last() == Some(&tag) {
                tags.pop();
                output.push_str(token.as_str());
            }
        } else {
            output.push_str("<br/>");
        }
        cursor = token.end();
    }
    output.push_str(&escape_xml(&source[cursor..]));
    for tag in tags.into_iter().rev() {
        output.push_str(&format!("</{tag}>"));
    }
    output
}

pub(super) fn table_xhtml(html: &str) -> Option<String> {
    fn append(node: Node<'_, '_>, output: &mut String) {
        if node.is_text() {
            output.push_str(&inline_xhtml(node.text().unwrap_or_default()));
            return;
        }
        if !node.is_element() {
            return;
        }
        let tag = node.tag_name().name();
        if tag == "br" {
            output.push_str("<br/>");
            return;
        }
        output.push_str(&format!("<{tag}"));
        for attr in node.attributes() {
            output.push_str(&format!(
                " {}=\"{}\"",
                attr.name(),
                escape_xml(attr.value())
            ));
        }
        if matches!(tag, "td" | "th") && numeric_token(cell_text(node).trim()) {
            output.push_str(" class=\"paper-number\"");
        }
        output.push('>');
        for child in node.children() {
            append(child, output);
        }
        output.push_str(&format!("</{tag}>"));
    }
    let document = Document::parse(html).ok()?;
    let mut output = String::new();
    append(document.root_element(), &mut output);
    Some(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distinguishes_source_table_corruption_from_valid_spans_and_multiple_lines() {
        let recognized = sanitize_table_html(
            r#"<table onclick="alert(1)"><tr><th colspan="2">Results</th></tr><tr><td>β<sup>1</sup></td><td>-0.05<br>(0.66)</td></tr></table>"#,
        );
        assert!(!table_needs_review(&recognized));
        assert!(table_to_markdown(&recognized).is_none());
        assert!(recognized.contains(r#"colspan="2""#));
        assert!(recognized.contains("β<sup>1</sup>"));
        assert!(!recognized.contains("onclick"));
        let merged = sanitize_table_html(
            r#"<table><tr><th>Ticker</th><th colspan="2">Results</th></tr><tr><td>AMD</td><td colspan="2">64% 9.96 98% 382</td></tr></table>"#,
        );
        assert!(table_needs_review(&merged));
        let fragmented = sanitize_table_html("<table><tr><td></td><td>Ave</td><td>rage res</td><td>ults</td><td></td><td>Hy</td><td>pothesis te</td><td>sting</td></tr><tr><td>Ticker</td><td>A</td><td>B</td><td>C</td><td>D</td><td>E</td><td>F</td><td>G</td></tr></table>");
        assert!(table_needs_review(&fragmented));
    }

    #[test]
    fn emits_offline_mathml_and_retains_unrecognized_latex_as_text() {
        let input = r"where $d_{\mathrm{model}}=512$ and $\sqrt{d}$ with so<u>ftmax</u>.";
        let body = inline_xhtml(input);
        assert_eq!(body.matches("<math ").count(), 2);
        assert!(body.contains("<u>ftmax</u>"));
        assert!(inline_xhtml("Costs $10 to $20.").contains("$10 to $20"));
        let formula = mathml(r"\begin{aligned}PE_{pos,2i}&=\sin(pos/10000^{2i/d})\\PE_{pos,2i+1}&=\cos(pos/10000^{2i/d})\end{aligned}", true).unwrap();
        assert!(formula.contains("<mtable"));
        assert!(formula.contains("display=\"block\""));
        let inequality = mathml(r"t_0 < t_1 < \ldots < T\tag{3}", true).unwrap();
        assert!(inequality.contains("&lt;"));
        assert!(inequality.contains(">(3)</span>"));
        let styled = mathml(r"\textstyle\frac{x}{y}", false).unwrap();
        assert!(!styled.contains("<mrow displaystyle"));
        assert!(inline_xhtml(r"$\seamindUnsupported{2}$").contains("math-source"));
    }
}

//! High-performance Markdown parser and HTML sanitizer for ABot.
//!
//! Provides fast single-pass rendering of streaming chat markdown with strict
//! XSS sanitization matching ABot's security requirements (blocking script, iframe,
//! javascript: URLs, and event attributes).

/// Set of allowed HTML tags in ABot chat outputs (mirrors js/utils.js)
fn is_allowed_tag(tag: &str) -> bool {
    matches!(
        tag,
        "a" | "b" | "blockquote" | "br" | "code" | "dd" | "del" | "details" | "div"
            | "dl" | "dt" | "em" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "hr"
            | "i" | "img" | "ins" | "kbd" | "li" | "ol" | "p" | "pre" | "q" | "rp"
            | "rt" | "ruby" | "s" | "samp" | "small" | "span" | "strike" | "strong"
            | "sub" | "summary" | "sup" | "table" | "tbody" | "td" | "tfoot" | "th"
            | "thead" | "tr" | "u" | "ul" | "var"
    )
}

fn is_allowed_attr(attr: &str) -> bool {
    matches!(
        attr,
        "href"
            | "src"
            | "alt"
            | "title"
            | "class"
            | "target"
            | "rel"
            | "id"
            | "align"
            | "valign"
            | "width"
            | "height"
            | "colspan"
            | "rowspan"
    )
}

/// Escapes standard HTML special characters
pub fn escape_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for c in input.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    out
}

/// Quote-aware HTML attribute parser so multi-word values (e.g. class="a b") stay intact.
fn parse_tag_attributes(raw_attrs: &str) -> Vec<(String, String)> {
    let mut attrs = Vec::new();
    let bytes = raw_attrs.as_bytes();
    let len = bytes.len();
    let mut i = 0;

    while i < len {
        while i < len && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
            i += 1;
        }
        if i >= len {
            break;
        }

        let name_start = i;
        while i < len && !bytes[i].is_ascii_whitespace() && bytes[i] != b'=' && bytes[i] != b'/' {
            i += 1;
        }
        let attr_name = raw_attrs[name_start..i].to_lowercase();

        while i < len && bytes[i].is_ascii_whitespace() {
            i += 1;
        }

        if i < len && bytes[i] == b'=' {
            i += 1;
            while i < len && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            let val = if i < len && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let quote = bytes[i];
                i += 1;
                let val_start = i;
                while i < len && bytes[i] != quote {
                    i += 1;
                }
                let slice = &raw_attrs[val_start..i];
                if i < len {
                    i += 1;
                }
                slice.to_string()
            } else {
                let val_start = i;
                while i < len && !bytes[i].is_ascii_whitespace() {
                    i += 1;
                }
                raw_attrs[val_start..i].to_string()
            };
            if !attr_name.is_empty() {
                attrs.push((attr_name, val));
            }
        }
    }

    attrs
}

/// Decodes numeric and common named HTML entities for URL-scheme inspection.
fn decode_html_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '&' {
            if let Some(semi_rel) = chars[i + 1..].iter().take(12).position(|&c| c == ';') {
                let entity: String = chars[i + 1..i + 1 + semi_rel].iter().collect();
                let decoded = if let Some(hex) = entity.strip_prefix("#x").or_else(|| entity.strip_prefix("#X")) {
                    u32::from_str_radix(hex, 16).ok().and_then(char::from_u32)
                } else if let Some(dec) = entity.strip_prefix('#') {
                    dec.parse::<u32>().ok().and_then(char::from_u32)
                } else {
                    match entity.to_lowercase().as_str() {
                        "colon" => Some(':'),
                        "tab" => Some('\t'),
                        "newline" => Some('\n'),
                        "amp" => Some('&'),
                        "lt" => Some('<'),
                        "gt" => Some('>'),
                        "quot" => Some('"'),
                        "apos" => Some('\''),
                        _ => None,
                    }
                };
                if let Some(ch) = decoded {
                    out.push(ch);
                    i += semi_rel + 2;
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

/// Strict URL allowlist matching browsers' scheme normalization (blocks entity & tab/newline bypasses).
fn is_safe_url(raw: &str, allow_mailto: bool) -> bool {
    let decoded = decode_html_entities(raw);
    let compact: String = decoded
        .chars()
        .filter(|c| !c.is_control() && !c.is_whitespace())
        .collect();
    if compact.is_empty() {
        return false;
    }
    let lower = compact.to_lowercase();
    if lower.starts_with("https://") || lower.starts_with("http://") {
        return true;
    }
    if allow_mailto && lower.starts_with("mailto:") {
        return true;
    }
    if lower.starts_with('#') || lower.starts_with("./") || lower.starts_with("../") {
        return true;
    }
    // Single-slash relative path allowed; protocol-relative `//` rejected.
    lower.starts_with('/') && !lower.starts_with("//")
}

/// Sanitizes an existing HTML string by stripping forbidden tags and attributes
pub fn sanitize_html(raw_html: &str) -> String {
    let mut result = String::with_capacity(raw_html.len());
    let mut chars = raw_html.chars().peekable();

    while let Some(c) = chars.next() {
        if c == '<' {
            // Skip HTML comments <!-- ... -->
            let mut look = chars.clone();
            if look.next() == Some('!') && look.next() == Some('-') && look.next() == Some('-') {
                chars.next();
                chars.next();
                chars.next();
                let mut prev2 = '\0';
                let mut prev1 = '\0';
                for nc in chars.by_ref() {
                    if prev2 == '-' && prev1 == '-' && nc == '>' {
                        break;
                    }
                    prev2 = prev1;
                    prev1 = nc;
                }
                continue;
            }

            let mut tag_content = String::new();
            let mut is_closing = false;
            let mut closed = false;

            if let Some(&'/') = chars.peek() {
                is_closing = true;
                chars.next();
            }

            for next_c in chars.by_ref() {
                if next_c == '>' {
                    closed = true;
                    break;
                }
                tag_content.push(next_c);
            }

            if !closed {
                result.push_str("&lt;");
                if is_closing {
                    result.push('/');
                }
                result.push_str(&escape_html(&tag_content));
                continue;
            }

            let trimmed = tag_content.trim();
            if trimmed.is_empty() {
                continue;
            }

            let split_idx = trimmed
                .find(|ch: char| ch.is_whitespace() || ch == '/')
                .unwrap_or(trimmed.len());
            let tag_name = trimmed[..split_idx].to_lowercase();
            let raw_attrs = &trimmed[split_idx..];

            if tag_name.is_empty() || !is_allowed_tag(&tag_name) {
                continue;
            }

            if is_closing {
                result.push_str(&format!("</{}>", tag_name));
                continue;
            }

            let mut safe_attrs = Vec::new();
            let is_link = tag_name == "a";
            let mut has_href = false;

            for (attr_name, raw_val) in parse_tag_attributes(raw_attrs) {
                if attr_name.starts_with("on") || !is_allowed_attr(&attr_name) {
                    continue;
                }

                if attr_name == "href" || attr_name == "src" {
                    if !is_safe_url(&raw_val, attr_name == "href") {
                        continue;
                    }
                    if attr_name == "href" {
                        has_href = true;
                    }
                }

                // Skip explicit target/rel on links since we enforce safe values below
                if is_link && (attr_name == "target" || attr_name == "rel") {
                    continue;
                }

                safe_attrs.push(format!("{}=\"{}\"", attr_name, escape_html(&raw_val)));
            }

            if is_link && has_href {
                safe_attrs.push("target=\"_blank\"".to_string());
                safe_attrs.push("rel=\"noopener noreferrer\"".to_string());
            }

            if safe_attrs.is_empty() {
                result.push_str(&format!("<{}>", tag_name));
            } else {
                result.push_str(&format!("<{} {}>", tag_name, safe_attrs.join(" ")));
            }
        } else {
            result.push(c);
        }
    }

    result
}

fn is_ordered_list_line(trimmed: &str) -> Option<&str> {
    let bytes = trimmed.as_bytes();
    let mut idx = 0;
    while idx < bytes.len() && bytes[idx].is_ascii_digit() {
        idx += 1;
    }
    if idx > 0 && idx + 1 < bytes.len() && (bytes[idx] == b'.' || bytes[idx] == b')') && bytes[idx + 1] == b' ' {
        Some(&trimmed[idx + 2..])
    } else {
        None
    }
}

fn is_table_separator(trimmed: &str) -> bool {
    if !trimmed.contains('|') || !trimmed.contains('-') {
        return false;
    }
    trimmed
        .trim_matches('|')
        .split('|')
        .all(|cell| {
            let c = cell.trim();
            !c.is_empty() && c.chars().all(|ch| ch == '-' || ch == ':')
        })
}

fn parse_table_cells(trimmed: &str) -> Vec<&str> {
    trimmed
        .trim()
        .trim_start_matches('|')
        .trim_end_matches('|')
        .split('|')
        .map(|s| s.trim())
        .collect()
}

fn close_open_lists(out: &mut String, in_ul: &mut bool, in_ol: &mut bool) {
    if *in_ul {
        out.push_str("</ul>\n");
        *in_ul = false;
    }
    if *in_ol {
        out.push_str("</ol>\n");
        *in_ol = false;
    }
}

/// Renders a markdown string to sanitized, safe HTML
pub fn render_markdown_to_safe_html(input: &str) -> String {
    if input.is_empty() {
        return String::new();
    }

    let mut out = String::with_capacity(input.len() * 2);
    let lines: Vec<&str> = input.lines().collect();
    let mut in_code_block = false;
    let mut code_block_lang = String::new();
    let mut code_buffer = String::new();
    let mut in_ul = false;
    let mut in_ol = false;

    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();

        // Check for code fence toggles: ```lang
        if trimmed.starts_with("```") {
            if in_code_block {
                let lang_attr = if !code_block_lang.is_empty() {
                    format!(" class=\"language-{}\"", escape_html(&code_block_lang))
                } else {
                    String::new()
                };
                out.push_str(&format!(
                    "<pre><code{}>{}</code></pre>\n",
                    lang_attr,
                    escape_html(&code_buffer)
                ));
                code_buffer.clear();
                code_block_lang.clear();
                in_code_block = false;
            } else {
                close_open_lists(&mut out, &mut in_ul, &mut in_ol);
                code_block_lang = trimmed.trim_start_matches('`').trim().to_string();
                in_code_block = true;
            }
            i += 1;
            continue;
        }

        if in_code_block {
            if !code_buffer.is_empty() {
                code_buffer.push('\n');
            }
            code_buffer.push_str(line);
            i += 1;
            continue;
        }

        // Empty line
        if trimmed.is_empty() {
            close_open_lists(&mut out, &mut in_ul, &mut in_ol);
            i += 1;
            continue;
        }

        // GFM Tables: | col | col | followed by | --- | --- |
        if trimmed.contains('|') && i + 1 < lines.len() && is_table_separator(lines[i + 1].trim()) {
            close_open_lists(&mut out, &mut in_ul, &mut in_ol);
            let headers = parse_table_cells(trimmed);
            out.push_str("<table><thead><tr>");
            for h in &headers {
                out.push_str(&format!("<th>{}</th>", render_inline_spans(h)));
            }
            out.push_str("</tr></thead><tbody>");
            i += 2;
            while i < lines.len() {
                let row_trim = lines[i].trim();
                if row_trim.is_empty() || !row_trim.contains('|') {
                    break;
                }
                let cells = parse_table_cells(row_trim);
                out.push_str("<tr>");
                for cell in cells {
                    out.push_str(&format!("<td>{}</td>", render_inline_spans(cell)));
                }
                out.push_str("</tr>");
                i += 1;
            }
            out.push_str("</tbody></table>\n");
            continue;
        }

        // Headings (# Heading)
        if trimmed.starts_with('#') {
            let hashes = trimmed.chars().take_while(|&c| c == '#').count();
            if hashes <= 6 && trimmed.chars().nth(hashes).map_or(false, |c| c == ' ') {
                close_open_lists(&mut out, &mut in_ul, &mut in_ol);
                let heading_text = trimmed[hashes..].trim();
                out.push_str(&format!(
                    "<h{}>{}</h{}>\n",
                    hashes,
                    render_inline_spans(heading_text),
                    hashes
                ));
                i += 1;
                continue;
            }
        }

        // Horizontal rules
        if trimmed == "---" || trimmed == "***" || trimmed == "___" {
            close_open_lists(&mut out, &mut in_ul, &mut in_ol);
            out.push_str("<hr>\n");
            i += 1;
            continue;
        }

        // Blockquotes
        if trimmed.starts_with("> ") {
            close_open_lists(&mut out, &mut in_ul, &mut in_ol);
            let quote_content = &trimmed[2..];
            out.push_str(&format!(
                "<blockquote><p>{}</p></blockquote>\n",
                render_inline_spans(quote_content)
            ));
            i += 1;
            continue;
        }

        // Unordered list items (- item, * item)
        if trimmed.starts_with("- ") || trimmed.starts_with("* ") {
            if in_ol {
                out.push_str("</ol>\n");
                in_ol = false;
            }
            if !in_ul {
                out.push_str("<ul>\n");
                in_ul = true;
            }
            let item_content = &trimmed[2..];
            out.push_str(&format!(
                "<li>{}</li>\n",
                render_inline_spans(item_content)
            ));
            i += 1;
            continue;
        }

        // Ordered list items (1. item)
        if let Some(item_content) = is_ordered_list_line(trimmed) {
            if in_ul {
                out.push_str("</ul>\n");
                in_ul = false;
            }
            if !in_ol {
                out.push_str("<ol>\n");
                in_ol = true;
            }
            out.push_str(&format!(
                "<li>{}</li>\n",
                render_inline_spans(item_content)
            ));
            i += 1;
            continue;
        }

        // Regular paragraph text
        close_open_lists(&mut out, &mut in_ul, &mut in_ol);
        out.push_str(&format!("<p>{}</p>\n", render_inline_spans(line)));
        i += 1;
    }

    if in_code_block {
        let lang_attr = if !code_block_lang.is_empty() {
            format!(" class=\"language-{}\"", escape_html(&code_block_lang))
        } else {
            String::new()
        };
        out.push_str(&format!(
            "<pre><code{}>{}</code></pre>\n",
            lang_attr,
            escape_html(&code_buffer)
        ));
    }

    close_open_lists(&mut out, &mut in_ul, &mut in_ol);

    sanitize_html(&out)
}

/// Renders inline markdown formatting: `code`, ~~del~~, **bold**, *italic*, [link](url)
fn render_inline_spans(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let chars: Vec<char> = input.chars().collect();
    let len = chars.len();

    while i < len {
        // Inline code `code`
        if chars[i] == '`' {
            if let Some(close_idx) = chars[i + 1..].iter().position(|&c| c == '`') {
                let code_content: String = chars[i + 1..i + 1 + close_idx].iter().collect();
                out.push_str(&format!("<code>{}</code>", escape_html(&code_content)));
                i += close_idx + 2;
                continue;
            }
        }

        // Strikethrough ~~text~~
        if i + 1 < len && chars[i] == '~' && chars[i + 1] == '~' {
            let rest: String = chars[i + 2..].iter().collect();
            if let Some(close_bytes) = rest.find("~~") {
                let del_content = &rest[..close_bytes];
                let consumed_chars = del_content.chars().count();
                out.push_str(&format!("<del>{}</del>", render_inline_spans(del_content)));
                i += consumed_chars + 4;
                continue;
            }
        }

        // Bold **text** (note: rest.find returns byte offset — slice rest before counting chars)
        if i + 1 < len && chars[i] == '*' && chars[i + 1] == '*' {
            let rest: String = chars[i + 2..].iter().collect();
            if let Some(close_bytes) = rest.find("**") {
                let bold_content = &rest[..close_bytes];
                let consumed_chars = bold_content.chars().count();
                out.push_str(&format!("<strong>{}</strong>", render_inline_spans(bold_content)));
                i += consumed_chars + 4;
                continue;
            }
        }

        // Italic *text*
        if chars[i] == '*' {
            let rest: String = chars[i + 1..].iter().collect();
            if let Some(close_bytes) = rest.find('*') {
                let italic_content = &rest[..close_bytes];
                let consumed_chars = italic_content.chars().count();
                out.push_str(&format!("<em>{}</em>", render_inline_spans(italic_content)));
                i += consumed_chars + 2;
                continue;
            }
        }

        // Markdown links [text](url)
        if chars[i] == '[' {
            let rest: String = chars[i..].iter().collect();
            if let Some(close_bracket) = rest.find(']') {
                if rest[close_bracket..].starts_with("](") {
                    if let Some(close_paren) = rest[close_bracket + 2..].find(')') {
                        let link_text = &rest[1..close_bracket];
                        let link_url = &rest[close_bracket + 2..close_bracket + 2 + close_paren];
                        let consumed_chars = rest[..close_bracket + 3 + close_paren].chars().count();

                        let safe_url = link_url.trim();
                        if is_safe_url(safe_url, true) {
                            out.push_str(&format!(
                                "<a href=\"{}\" target=\"_blank\" rel=\"noopener noreferrer\">{}</a>",
                                escape_html(safe_url),
                                escape_html(link_text)
                            ));
                        } else {
                            out.push_str(&escape_html(link_text));
                        }

                        i += consumed_chars;
                        continue;
                    }
                }
            }
        }

        match chars[i] {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
        i += 1;
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_escape_html() {
        assert_eq!(escape_html("<script>alert('xss')</script>"), "&lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt;");
    }

    #[test]
    fn test_render_headings_and_code() {
        let md = "# Title\n```rust\nfn main() {}\n```";
        let html = render_markdown_to_safe_html(md);
        assert!(html.contains("<h1>Title</h1>"));
        assert!(html.contains("<code class=\"language-rust\">fn main() {}</code>"));
    }

    #[test]
    fn test_quoted_attrs_tables_and_ordered_lists() {
        let sanitized = sanitize_html("<a href=\"https://example.com\" title=\"two words\" onclick=\"bad()\">hi</a>");
        assert!(sanitized.contains("title=\"two words\""));
        assert!(!sanitized.contains("onclick"));

        let md = "1. First\n2. Second\n\n| A | B |\n| --- | --- |\n| 1 | 2 |";
        let html = render_markdown_to_safe_html(md);
        assert!(html.contains("<ol>"));
        assert!(html.contains("<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>"));
    }

    #[test]
    fn test_utf8_char_indexing_safety() {
        let md = "**bold — dash** and *italic — ok*";
        let html = render_markdown_to_safe_html(md);
        assert!(html.contains("<strong>bold — dash</strong>"));
        assert!(html.contains("<em>italic — ok</em>"));
    }

    #[test]
    fn test_xss_protection() {
        let md = "[Click me](javascript:alert(1))\n[Tab](java\tscript:alert(1))\n[Ent](&#106;avascript:alert(1))\n<!-- secret -->\n<script>alert('hacked')</script>";
        let html = render_markdown_to_safe_html(md);
        assert!(!html.contains("href="));
        assert!(!html.contains("<script>"));
        assert!(!html.contains("<!--"));
    }
}

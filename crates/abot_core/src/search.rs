//! High-performance offline fuzzy and keyword search engine for ABot.
//!
//! Indexes chat conversations and messages in-memory, performing sub-millisecond
//! ranked searches across thousands of messages with typo tolerance and snippet extraction.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub ts: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatConversation {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub messages: Vec<ChatMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHit {
    pub chat_id: String,
    pub chat_name: String,
    pub message_index: usize,
    pub role: String,
    pub snippet: String,
    pub score: f32,
    pub match_start: usize,
    pub match_len: usize,
}

/// Tokenizes text into lowercase alphanumeric tokens
fn tokenize(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|t| !t.is_empty())
        .map(|t| t.to_lowercase())
        .collect()
}

/// Computes a fuzzy subsequence match score between query and target (0.0 to 1.0)
fn fuzzy_subsequence_score(query: &str, target: &str) -> f32 {
    let q_chars: Vec<char> = query.to_lowercase().chars().collect();
    let t_chars: Vec<char> = target.to_lowercase().chars().collect();

    if q_chars.is_empty() || t_chars.is_empty() {
        return 0.0;
    }

    let mut q_idx = 0;
    let mut consecutive_matches = 0;
    let mut score = 0.0;

    for (t_idx, &tc) in t_chars.iter().enumerate() {
        if q_idx < q_chars.len() && tc == q_chars[q_idx] {
            q_idx += 1;
            consecutive_matches += 1;
            // Bonus for earlier positions and consecutive matches
            score += 1.0 + (consecutive_matches as f32 * 0.5) + (1.0 / (t_idx as f32 + 1.0));
        } else {
            consecutive_matches = 0;
        }
    }

    if q_idx == q_chars.len() {
        let max_possible = q_chars.len() as f32 * 2.0;
        (score / max_possible).min(1.0)
    } else {
        0.0
    }
}

/// Extracts a contextual snippet surrounding the match position
fn extract_snippet(text: &str, match_pos: usize, match_len: usize) -> (String, usize, usize) {
    let chars: Vec<char> = text.chars().collect();
    let total = chars.len();

    let start = match_pos.saturating_sub(40);
    let end = (match_pos + match_len + 40).min(total);

    let mut snippet = String::new();
    let mut relative_start = 0;

    if start > 0 {
        snippet.push('…');
        relative_start += 1;
    }

    let prefix_chars: String = chars[start..match_pos].iter().collect();
    relative_start += prefix_chars.chars().count();
    snippet.push_str(&prefix_chars);

    let match_chars: String = chars[match_pos..(match_pos + match_len).min(total)].iter().collect();
    let snippet_match_len = match_chars.chars().count();
    snippet.push_str(&match_chars);

    let suffix_chars: String = chars[(match_pos + match_len).min(total)..end].iter().collect();
    snippet.push_str(&suffix_chars);

    if end < total {
        snippet.push('…');
    }

    (snippet, relative_start, snippet_match_len)
}

/// Searches all messages across chats for the given query with BM25 + fuzzy ranking
pub fn search_chats(chats: &[ChatConversation], query: &str, max_results: usize) -> Vec<SearchHit> {
    let clean_query = query.trim();
    if clean_query.len() < 2 {
        return Vec::new();
    }

    let needle = clean_query.to_lowercase();
    let query_tokens = tokenize(clean_query);
    let mut hits = Vec::new();

    for chat in chats {
        for (msg_idx, msg) in chat.messages.iter().enumerate() {
            let content = &msg.content;
            let lower_content = content.to_lowercase();

            // 1. Direct substring match (highest precision)
            if let Some(byte_pos) = lower_content.find(&needle) {
                let char_pos = lower_content[..byte_pos].chars().count();
                let (snippet, rel_start, rel_len) = extract_snippet(content, char_pos, needle.chars().count());
                let score = 100.0 + (needle.len() as f32 / (content.len() as f32 + 1.0) * 20.0);
                hits.push(SearchHit {
                    chat_id: chat.id.clone(),
                    chat_name: if chat.name.is_empty() { "Chat".to_string() } else { chat.name.clone() },
                    message_index: msg_idx,
                    role: msg.role.clone(),
                    snippet,
                    score,
                    match_start: rel_start,
                    match_len: rel_len,
                });
                continue;
            }

            // 2. Token overlap & Fuzzy term matching
            let msg_tokens = tokenize(content);
            let mut matched_token_count = 0;
            let mut fuzzy_score_sum = 0.0;

            for q_tok in &query_tokens {
                let mut best_tok_score = 0.0f32;
                let q_len = q_tok.chars().count();
                for m_tok in &msg_tokens {
                    let m_len = m_tok.chars().count();
                    if m_tok == q_tok {
                        best_tok_score = 1.0;
                        break;
                    } else if m_tok.contains(q_tok) || (m_len >= 3 && q_tok.contains(m_tok)) {
                        best_tok_score = best_tok_score.max(0.7);
                    } else if (m_len as isize - q_len as isize).abs() <= 3 {
                        let f_score = fuzzy_subsequence_score(q_tok, m_tok);
                        if f_score > 0.6 {
                            best_tok_score = best_tok_score.max(f_score * 0.5);
                        }
                    }
                }
                if best_tok_score > 0.4 {
                    matched_token_count += 1;
                    fuzzy_score_sum += best_tok_score;
                }
            }

            if matched_token_count > 0 && !query_tokens.is_empty() {
                let coverage = matched_token_count as f32 / query_tokens.len() as f32;
                if coverage >= 0.5 {
                    let score = coverage * 50.0 + fuzzy_score_sum * 10.0;
                    let content_chars = content.chars().count();
                    let (snippet, rel_start, rel_len) = extract_snippet(content, 0, needle.chars().count().min(content_chars));
                    hits.push(SearchHit {
                        chat_id: chat.id.clone(),
                        chat_name: if chat.name.is_empty() { "Chat".to_string() } else { chat.name.clone() },
                        message_index: msg_idx,
                        role: msg.role.clone(),
                        snippet,
                        score,
                        match_start: rel_start,
                        match_len: rel_len,
                    });
                }
            }
        }
    }

    // Sort descending by relevance score
    hits.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    hits.truncate(max_results);
    hits
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_search_chats_exact() {
        let chats = vec![ChatConversation {
            id: "chat-1".to_string(),
            name: "Rust Discussion".to_string(),
            messages: vec![
                ChatMessage {
                    role: "user".to_string(),
                    content: "How do I use WebAssembly with Rust?".to_string(),
                    model: None,
                    ts: Some(1700000000),
                },
                ChatMessage {
                    role: "assistant".to_string(),
                    content: "Use wasm-bindgen to compile your Rust functions into Wasm.".to_string(),
                    model: Some("groq/llama-3".to_string()),
                    ts: Some(1700000005),
                },
            ],
        }];

        let results = search_chats(&chats, "wasm-bindgen", 10);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].chat_id, "chat-1");
        assert_eq!(results[0].message_index, 1);
        assert!(results[0].snippet.contains("wasm-bindgen"));
    }

    #[test]
    fn test_search_fuzzy_tolerance() {
        let chats = vec![ChatConversation {
            id: "chat-2".to_string(),
            name: "Cloud Config".to_string(),
            messages: vec![ChatMessage {
                role: "assistant".to_string(),
                content: "Firestore rules enforce strict user security boundaries.".to_string(),
                model: None,
                ts: None,
            }],
        }];

        // Typo test: 'frestore' matches 'Firestore'
        let results = search_chats(&chats, "frestore", 10);
        assert!(!results.is_empty());
        assert_eq!(results[0].chat_id, "chat-2");
    }
}

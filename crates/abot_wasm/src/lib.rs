//! WebAssembly bindings for ABot high-performance client operations.
//! Compiles to wasm32-unknown-unknown with wasm-bindgen.

use abot_core::markdown::render_markdown_to_safe_html;
use abot_core::search::{search_chats, ChatConversation};
use abot_core::vault::{decrypt_vault, encrypt_vault, pack_archive, unpack_archive};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(start)]
pub fn init() {
    // Optional wasm panic hook initialization
}

/// Returns the compiled Wasm engine identity and version
#[wasm_bindgen]
pub fn wasm_version() -> String {
    format!(
        "ABot Rust Wasm Engine v{} (wasm32-unknown-unknown)",
        abot_core::ENGINE_VERSION
    )
}

/// High-speed client-side Markdown rendering and strict HTML sanitization
#[wasm_bindgen]
pub fn render_safe_markdown_wasm(markdown_input: &str) -> String {
    render_markdown_to_safe_html(markdown_input)
}

/// Offline ranked keyword and fuzzy search over chat conversations
#[wasm_bindgen]
pub fn search_chats_wasm(chats_json: &str, query: &str, max_results: usize) -> Result<String, JsValue> {
    let chats: Vec<ChatConversation> = serde_json::from_str(chats_json)
        .map_err(|e| JsValue::from_str(&format!("JSON deserialize error: {}", e)))?;

    let hits = search_chats(&chats, query, max_results);

    serde_json::to_string(&hits)
        .map_err(|e| JsValue::from_str(&format!("JSON serialize error: {}", e)))
}

/// Zero-knowledge client-side chat vault encryption
#[wasm_bindgen]
pub fn encrypt_vault_wasm(chat_json: &str, passphrase: &str, timestamp: f64) -> Result<String, JsValue> {
    encrypt_vault(chat_json, passphrase, timestamp as i64)
        .map_err(|e| JsValue::from_str(&e))
}

/// Zero-knowledge client-side chat vault decryption
#[wasm_bindgen]
pub fn decrypt_vault_wasm(vault_json: &str, passphrase: &str) -> Result<String, JsValue> {
    decrypt_vault(vault_json, passphrase)
        .map_err(|e| JsValue::from_str(&e))
}

/// Pack unencrypted chat into compressed, checksum-verified archive
#[wasm_bindgen]
pub fn pack_archive_wasm(chat_json: &str, timestamp: f64) -> Result<String, JsValue> {
    pack_archive(chat_json, timestamp as i64)
        .map_err(|e| JsValue::from_str(&e))
}

/// Unpack compressed chat archive with integrity verification
#[wasm_bindgen]
pub fn unpack_archive_wasm(archive_json: &str) -> Result<String, JsValue> {
    unpack_archive(archive_json)
        .map_err(|e| JsValue::from_str(&e))
}

//! ABot Core Systems Library
//!
//! Provides native Rust implementations of performance-critical ABot operations:
//! 1. `markdown`: Tokenization, fence formatting, and strict XSS sanitization.
//! 2. `search`: Offline inverted-index keyword & fuzzy chat message search.
//! 3. `vault`: Zero-knowledge encryption, PBKDF2 key derivation, checksums, and compression.

pub mod markdown;
pub mod search;
pub mod vault;

pub const ENGINE_VERSION: &str = "0.1.0";

//! Secure Chat Vault: Zero-Knowledge Client-Side Encryption & Compressed Export for ABot.
//!
//! Provides encrypted chat backup/restore using PBKDF2-HMAC-SHA256 key derivation,
//! ChaCha20-Poly1305 authenticated encryption, Deflate compression, and SHA-256 checksums.

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};
use flate2::read::{DeflateDecoder, DeflateEncoder};
use flate2::Compression;
use pbkdf2::pbkdf2_hmac;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Read;

const PBKDF2_ROUNDS: u32 = 60_000;
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;

#[derive(Debug, Serialize, Deserialize)]
pub struct EncryptedVaultContainer {
    pub format: String,
    pub version: u32,
    pub encrypted: bool,
    pub salt: String,
    pub nonce: String,
    pub ciphertext: String,
    pub checksum: String,
    pub created_at: i64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CompressedArchiveContainer {
    pub format: String,
    pub version: u32,
    pub encrypted: bool,
    pub payload: String,
    pub checksum: String,
    pub created_at: i64,
}

/// Computes SHA-256 hex digest
pub fn compute_sha256(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    format!("{:x}", hasher.finalize())
}

/// Derives a 32-byte key from passphrase and salt using PBKDF2-HMAC-SHA256
fn derive_key(passphrase: &str, salt: &[u8]) -> [u8; 32] {
    let mut key = [0u8; 32];
    pbkdf2_hmac::<Sha256>(passphrase.as_bytes(), salt, PBKDF2_ROUNDS, &mut key);
    key
}

/// Generates pseudo-random bytes deterministically seeded from system timestamp and counter
fn generate_nonce_and_salt(seed: &str) -> ([u8; SALT_LEN], [u8; NONCE_LEN]) {
    let hash = Sha256::digest(seed.as_bytes());
    let mut salt = [0u8; SALT_LEN];
    let mut nonce = [0u8; NONCE_LEN];
    salt.copy_from_slice(&hash[0..SALT_LEN]);
    nonce.copy_from_slice(&hash[SALT_LEN..SALT_LEN + NONCE_LEN]);
    (salt, nonce)
}

/// Compresses bytes using Deflate
pub fn compress_deflate(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut encoder = DeflateEncoder::new(data, Compression::default());
    let mut compressed = Vec::new();
    encoder
        .read_to_end(&mut compressed)
        .map_err(|e| format!("Compression failed: {}", e))?;
    Ok(compressed)
}

/// Decompresses bytes using Deflate
pub fn decompress_deflate(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut decoder = DeflateDecoder::new(data);
    let mut decompressed = Vec::new();
    decoder
        .read_to_end(&mut decompressed)
        .map_err(|e| format!("Decompression failed: {}", e))?;
    Ok(decompressed)
}

/// Encrypts and packages chat JSON into a secure vault container
pub fn encrypt_vault(chat_json: &str, passphrase: &str, timestamp: i64) -> Result<String, String> {
    if passphrase.trim().is_empty() {
        return Err("Passphrase cannot be empty".to_string());
    }

    let checksum = compute_sha256(chat_json.as_bytes());
    let compressed_plain = compress_deflate(chat_json.as_bytes())?;

    let seed = format!("{}-{}-{}", passphrase, timestamp, checksum);
    let (salt, nonce) = generate_nonce_and_salt(&seed);

    let key_bytes = derive_key(passphrase, &salt);
    let key = Key::from_slice(&key_bytes);
    let cipher = ChaCha20Poly1305::new(key);
    let nonce_ref = Nonce::from_slice(&nonce);

    let ciphertext = cipher
        .encrypt(nonce_ref, compressed_plain.as_ref())
        .map_err(|e| format!("Encryption error: {}", e))?;

    let container = EncryptedVaultContainer {
        format: "abot-vault-v1".to_string(),
        version: 1,
        encrypted: true,
        salt: BASE64.encode(salt),
        nonce: BASE64.encode(nonce),
        ciphertext: BASE64.encode(ciphertext),
        checksum,
        created_at: timestamp,
    };

    serde_json::to_string_pretty(&container)
        .map_err(|e| format!("Serialization error: {}", e))
}

/// Decrypts a vault container back into raw chat JSON
pub fn decrypt_vault(vault_json: &str, passphrase: &str) -> Result<String, String> {
    let container: EncryptedVaultContainer = serde_json::from_str(vault_json)
        .map_err(|e| format!("Invalid vault format: {}", e))?;

    if container.format != "abot-vault-v1" {
        return Err(format!("Unsupported vault format: {}", container.format));
    }

    let salt = BASE64
        .decode(&container.salt)
        .map_err(|e| format!("Invalid salt encoding: {}", e))?;
    let nonce = BASE64
        .decode(&container.nonce)
        .map_err(|e| format!("Invalid nonce encoding: {}", e))?;
    let ciphertext = BASE64
        .decode(&container.ciphertext)
        .map_err(|e| format!("Invalid ciphertext encoding: {}", e))?;

    let key_bytes = derive_key(passphrase, &salt);
    let key = Key::from_slice(&key_bytes);
    let cipher = ChaCha20Poly1305::new(key);
    let nonce_ref = Nonce::from_slice(&nonce);

    let decrypted_compressed = cipher
        .decrypt(nonce_ref, ciphertext.as_ref())
        .map_err(|_| "Decryption failed: Incorrect password or corrupted payload".to_string())?;

    let decompressed_plain = decompress_deflate(&decrypted_compressed)?;
    let actual_checksum = compute_sha256(&decompressed_plain);

    if actual_checksum != container.checksum {
        return Err("Integrity check failed: Checksum mismatch".to_string());
    }

    String::from_utf8(decompressed_plain)
        .map_err(|e| format!("UTF-8 decoding failed: {}", e))
}

/// Packs an unencrypted, compressed chat archive
pub fn pack_archive(chat_json: &str, timestamp: i64) -> Result<String, String> {
    let checksum = compute_sha256(chat_json.as_bytes());
    let compressed = compress_deflate(chat_json.as_bytes())?;

    let container = CompressedArchiveContainer {
        format: "abot-archive-v1".to_string(),
        version: 1,
        encrypted: false,
        payload: BASE64.encode(compressed),
        checksum,
        created_at: timestamp,
    };

    serde_json::to_string_pretty(&container)
        .map_err(|e| format!("Serialization error: {}", e))
}

/// Unpacks a compressed chat archive
pub fn unpack_archive(archive_json: &str) -> Result<String, String> {
    let container: CompressedArchiveContainer = serde_json::from_str(archive_json)
        .map_err(|e| format!("Invalid archive format: {}", e))?;

    let compressed = BASE64
        .decode(&container.payload)
        .map_err(|e| format!("Invalid payload encoding: {}", e))?;

    let decompressed = decompress_deflate(&compressed)?;
    let actual_checksum = compute_sha256(&decompressed);

    if actual_checksum != container.checksum {
        return Err("Archive integrity check failed: Checksum mismatch".to_string());
    }

    String::from_utf8(decompressed)
        .map_err(|e| format!("UTF-8 decoding failed: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_vault_roundtrip() {
        let chat_json = r#"{"name":"Confidential Chat","messages":[{"role":"user","content":"Secret key 12345"}]}"#;
        let password = "SuperSecretPassword!42";

        let encrypted = encrypt_vault(chat_json, password, 1700000000).expect("encryption succeeds");
        assert!(encrypted.contains("abot-vault-v1"));

        let decrypted = decrypt_vault(&encrypted, password).expect("decryption succeeds");
        assert_eq!(decrypted, chat_json);
    }

    #[test]
    fn test_wrong_password_fails() {
        let chat_json = r#"{"name":"Test","messages":[]}"#;
        let encrypted = encrypt_vault(chat_json, "correct-password", 1700000000).unwrap();

        let result = decrypt_vault(&encrypted, "wrong-password");
        assert!(result.is_err());
    }

    #[test]
    fn test_archive_roundtrip() {
        let chat_json = r#"{"name":"Big Chat","messages":[{"role":"assistant","content":"Long text content..."}]}"#;
        let packed = pack_archive(chat_json, 1700000000).expect("packing succeeds");
        assert!(packed.contains("abot-archive-v1"));

        let unpacked = unpack_archive(&packed).expect("unpacking succeeds");
        assert_eq!(unpacked, chat_json);
    }
}

/* tslint:disable */
/* eslint-disable */

/**
 * Zero-knowledge client-side chat vault decryption
 */
export function decrypt_vault_wasm(vault_json: string, passphrase: string): string;

/**
 * Zero-knowledge client-side chat vault encryption
 */
export function encrypt_vault_wasm(chat_json: string, passphrase: string, timestamp: number): string;

export function init(): void;

/**
 * Pack unencrypted chat into compressed, checksum-verified archive
 */
export function pack_archive_wasm(chat_json: string, timestamp: number): string;

/**
 * High-speed client-side Markdown rendering and strict HTML sanitization
 */
export function render_safe_markdown_wasm(markdown_input: string): string;

/**
 * Offline ranked keyword and fuzzy search over chat conversations
 */
export function search_chats_wasm(chats_json: string, query: string, max_results: number): string;

/**
 * Unpack compressed chat archive with integrity verification
 */
export function unpack_archive_wasm(archive_json: string): string;

/**
 * Returns the compiled Wasm engine identity and version
 */
export function wasm_version(): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly decrypt_vault_wasm: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly encrypt_vault_wasm: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly init: () => void;
    readonly pack_archive_wasm: (a: number, b: number, c: number) => [number, number, number, number];
    readonly render_safe_markdown_wasm: (a: number, b: number) => [number, number];
    readonly search_chats_wasm: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly unpack_archive_wasm: (a: number, b: number) => [number, number, number, number];
    readonly wasm_version: () => [number, number];
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;

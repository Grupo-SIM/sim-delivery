/// <reference types="vite/client" />

interface ImportMetaEnv {
	/** Public API base URL; set per deployment in `/config.js`, baked at build (Tauri), or via VITE_API_URL. */
	readonly VITE_API_URL?: string;
	/** Public app base URL; set per deployment in `/config.js`, baked at build (Tauri), or via VITE_APP_URL. */
	readonly VITE_APP_URL?: string;
	/** Public CDN base URL (including any path) serving media; unset disables image classes. */
	readonly VITE_CDN_URL?: string;
	/** Company identifier resolved at runtime (/config.js), build time (Tauri), or local dev fallback. */
	readonly VITE_COMPANY_SLUG?: string;
}

interface ImportMeta {
	readonly env: ImportMetaEnv;
}

declare const __APP_VERSION__: string;

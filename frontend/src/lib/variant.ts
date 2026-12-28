import { runtimeConfig } from "./runtime-config";

/** Company selected at runtime (/config.js), build time (Tauri inject), or local VITE_COMPANY_SLUG. */
export const slug = runtimeConfig.companySlug;

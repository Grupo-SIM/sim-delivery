export interface MetaTrackingConfig {
	metaCapiToken: string | null;
	metaPixelId: string | null;
}

/** Resolves effective Meta Pixel ID and CAPI token, with unit settings taking priority over company settings. */
export function resolveMetaTracking(
	company: MetaTrackingConfig,
	unit?: MetaTrackingConfig | null,
): MetaTrackingConfig {
	return {
		metaCapiToken: unit?.metaCapiToken || company.metaCapiToken || null,
		metaPixelId: unit?.metaPixelId || company.metaPixelId || null,
	};
}

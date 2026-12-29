import type { FileRouteTypes } from "@/routeTree.gen";

interface Covered {
	/** Names of the modals the file opens, completes and closes: the file or folder name of the component. */
	modals?: string[];
	/** Screens the file proves, as in the route tree. */
	screens?: FileRouteTypes["to"][];
}

/**
 * Declares what a spec file proves; write it at the top of the file, with literal names. It does nothing at runtime:
 * scripts/screen-coverage.ts reads it from the source and refuses screens and modals nobody declares.
 */
export function covers(_covered: Covered) {}

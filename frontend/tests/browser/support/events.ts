import type { Page } from "@playwright/test";

interface FakeSource extends EventTarget {
	fail: () => void;
	readyState: number;
	url: string;
}

/** Replaces EventSource: an intercepted answer cannot stay open, and a closed one would reconnect forever. */
export function installEvents() {
	const sources: FakeSource[] = [];
	class SimulatedEventSource extends EventTarget {
		static readonly CONNECTING = 0;
		static readonly OPEN = 1;
		static readonly CLOSED = 2;
		onerror: ((event: Event) => void) | null = null;
		onmessage: ((event: Event) => void) | null = null;
		onopen: ((event: Event) => void) | null = null;
		readyState = 0;
		readonly url: string;
		constructor(url: string | URL) {
			super();
			this.url = String(url);
			sources.push(this);
			setTimeout(() => {
				if (this.readyState !== 0) return;
				this.readyState = 1;
				this.dispatchEvent(new Event("open"));
			});
		}
		close() {
			this.readyState = 2;
		}
		override dispatchEvent(event: Event) {
			this[`on${event.type}` as "onopen"]?.(event);
			return super.dispatchEvent(event);
		}
		fail() {
			this.readyState = 0;
			this.dispatchEvent(new Event("error"));
		}
	}
	Object.assign(window, { __eventSources: sources, EventSource: SimulatedEventSource });
}

/** Streams the page has open. `path` is the one of the API: "/orders/events". */
export function createEvents(page: Page) {
	const open = (path: string) =>
		page.evaluate(
			wanted =>
				(window as unknown as { __eventSources: FakeSource[] }).__eventSources
					.filter(source => source.readyState === 1 && new URL(source.url).pathname === wanted)
					.map(source => source.url),
			path,
		);
	async function dispatch(path: string, name: string | null, data: string) {
		await page.waitForFunction(
			wanted =>
				(window as unknown as { __eventSources: FakeSource[] }).__eventSources.some(
					source => source.readyState === 1 && new URL(source.url).pathname === wanted,
				),
			path,
		);
		await page.evaluate(
			([wanted, event, text]) => {
				for (const source of (window as unknown as { __eventSources: FakeSource[] }).__eventSources) {
					if (source.readyState !== 1 || new URL(source.url).pathname !== wanted) continue;
					if (event === null) source.fail();
					else source.dispatchEvent(new MessageEvent(event!, { data: text }));
				}
			},
			[path, name, data] as const,
		);
	}
	return {
		/** Drops the stream, as when the connection is lost. */
		drop: (path: string) => dispatch(path, null, ""),
		/** Waits for the page to open the stream and sends it one event. */
		emit: (path: string, name: string, data: unknown = {}) => dispatch(path, name, JSON.stringify(data)),
		/** Addresses of the open streams of a path, with their query. */
		open,
	};
}

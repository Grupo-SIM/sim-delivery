import { beforeEach, describe, expect, it, mock } from "bun:test";
import * as actualReact from "react";

mock.module("react", () => ({
	...actualReact,
	useEffect: (effect: () => undefined | (() => void)) => effect(),
}));

const { useBrandingHead } = await import("./use-branding-head");

interface FakeLink {
	href: string;
	rel: string;
	removeAttribute: (name: string) => void;
	type?: string;
}

function createLink(rel: string, href: string, type?: string): FakeLink {
	return {
		href,
		rel,
		removeAttribute(name) {
			if (name === "type") this.type = undefined;
		},
		type,
	};
}

describe("useBrandingHead", () => {
	let links: FakeLink[];
	const page = { title: "Delivery" };

	beforeEach(() => {
		links = [createLink("icon", "/favicon.svg", "image/svg+xml")];
		page.title = "Delivery";
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: Object.assign(page, {
				createElement: () => createLink("", ""),
				head: { append: (link: FakeLink) => links.push(link) },
				querySelector: (selector: string) =>
					links.find(link => selector === `link[rel="${link.rel}"]`) ?? null,
			}),
		});
	});

	it("names the tab and sets both icons from the live company", () => {
		useBrandingHead({
			companyName: "Estação 237",
			logoUrl: "https://cdn.example.com/logo.png",
			mobileIconUrl: "https://cdn.example.com/app.png",
		});

		expect(page.title).toBe("Estação 237");
		expect(links.map(({ href, rel, type }) => ({ href, rel, type }))).toEqual([
			{ href: "https://cdn.example.com/logo.png", rel: "icon", type: undefined },
			{ href: "https://cdn.example.com/app.png", rel: "apple-touch-icon", type: undefined },
		]);
	});

	it("keeps the default icon when there is no artwork", () => {
		useBrandingHead({ companyName: "Estação 237", logoUrl: null });

		expect(links.map(link => link.href)).toEqual(["/favicon.svg"]);
	});
});

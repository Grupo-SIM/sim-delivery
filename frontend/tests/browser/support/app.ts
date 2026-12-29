import { test as base, expect, type Page } from "@playwright/test";
import type { Role } from "./api/domain";
import { createApi } from "./api/server";
import { serveBuild } from "./build";
import { type Company, companies, unitId } from "./company";
import { createEvents, installEvents } from "./events";

export interface OpenOptions {
	/** Slugs of the units a restricted role is assigned to. Default: all of `units`. */
	assignedUnits?: string[];
	/** Default: the first of `companies`. */
	company?: Company;
	/** Delay of every API answer, to make the first paint observable. */
	latencyMs?: number;
	/** Who is signed in; "visitor" is nobody. Default: "customer". */
	role?: Role;
	/** Slugs of the units of the company. Default: only "centro". */
	units?: string[];
	/** `companySlug` written by the deployment in /config.js; empty in the shared deployment. */
	withSlug?: boolean;
}

/** Apps opened by the running test; a worker runs one test at a time. */
const opened: { expected: RegExp[]; page: Page; problems: string[]; releaseAll: () => void }[] = [];

/** How far the page can be scrolled sideways, including what a clipped page container hides. */
export const horizontalOverflow = (page: Page) =>
	page.evaluate(() =>
		[document.documentElement, document.body, ...document.querySelectorAll("#root, .admin-shell, main")]
			.filter(element => element.scrollWidth > element.clientWidth + 1)
			.map(
				element =>
					`<${element.tagName.toLowerCase()} class="${element.className}"> ${element.scrollWidth}px in ${element.clientWidth}px`,
			),
	);

/**
 * Serves the build on the domain of the company and answers its API, without any request leaving the machine.
 * Nothing is loaded yet: prepare the state and the failures, then call `goto`.
 */
export async function openApp(page: Page, options: OpenOptions = {}) {
	const {
		company = companies[0],
		latencyMs = 0,
		role = "customer",
		units = ["centro"],
		withSlug = false,
	} = options;
	const { assignedUnits = units } = options;
	const api = await createApi({ assignedUnits, company, role, units }, latencyMs);
	const { problems } = api;
	const expected: RegExp[] = [];
	const origin = `https://${company.domain}`;
	const context = page.context();

	await context.route("**/*", async route => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.host === company.domain)
			return serveBuild(
				route,
				decodeURIComponent(url.pathname),
				withSlug ? { companySlug: company.slug } : {},
			);
		if (url.host === `cdn.${company.domain}`)
			return route.fulfill({
				body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
				contentType: "image/svg+xml",
				headers: { "access-control-allow-origin": "*" },
			});
		// Google Fonts is optional for the page.
		if (url.host.endsWith(".googleapis.com") || url.host.endsWith(".gstatic.com"))
			return route.fulfill({ body: "", contentType: "text/css" });
		if (url.host !== `api.${company.domain}`) {
			problems.push(`Unexpected request: ${request.method()} ${request.url()}`);
			return route.abort();
		}
		const headers = {
			"access-control-allow-credentials": "true",
			"access-control-allow-headers": "content-type,x-time-zone,x-unit-slug",
			"access-control-allow-methods": "DELETE,GET,PATCH,POST,PUT",
			"access-control-allow-origin": origin,
			"access-control-expose-headers": "content-disposition",
		};
		if (request.method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
		return api.answer(route, url, headers);
	});

	context.on("weberror", error => problems.push(`Uncaught error: ${error.error()}`));
	context.on("console", message => {
		// A failed API answer is chosen by the test; an unplanned one is already reported as an unexpected request.
		const fromApi = message.location().url.startsWith(`https://api.${company.domain}/`);
		if (message.type() === "error" && !(fromApi && message.text().startsWith("Failed to load resource")))
			problems.push(`Console error: ${message.text()}`);
	});

	await context.addInitScript(installEvents);
	await context.addInitScript(() => {
		// Decided beforehand: the banner would cover the page.
		if (!localStorage.getItem("privacy-consent"))
			localStorage.setItem(
				"privacy-consent",
				JSON.stringify({
					state: {
						analytics: false,
						decidedAt: "2026-12-01T00:00:00.000Z",
						marketing: false,
						policyVersion: "2026-10-29",
					},
					version: 0,
				}),
			);
	});

	const app = {
		api,
		company,
		/** Server-sent events: `app.events.emit("/orders/events", "orders-changed")`. */
		events: createEvents(page),
		/** A problem the scenario causes on purpose: it must happen, and does not fail the test. */
		expectProblem: (pattern: RegExp) => {
			expected.push(pattern);
		},
		goto: (path: string) => page.goto(origin + path),
		origin,
		page,
		/** Everything wrong noticed so far. Checked by itself at the end of the test. */
		problems,
		/** Id of a unit of the company, from its slug. */
		unitId: (slug?: string) => unitId(company, slug),
	};
	opened.push({ expected, page, problems, releaseAll: api.releaseAll });
	return app;
}

export type App = Awaited<ReturnType<typeof openApp>>;

/** `test` with the checks of every screen: console, unexpected requests, contract and horizontal scroll. */
export const test = base.extend({
	page: async ({ page: testPage }, use) => {
		opened.length = 0;
		await use(testPage);
		for (const { expected, page, problems, releaseAll } of opened.splice(0)) {
			if (!page.isClosed() && page.url() !== "about:blank")
				problems.push(...(await horizontalOverflow(page)).map(each => `Horizontal scroll: ${each}`));
			releaseAll();
			await page.context().unrouteAll({ behavior: "ignoreErrors" });
			const unexpected = problems.filter(problem => !expected.some(pattern => pattern.test(problem)));
			const missing = expected.filter(pattern => !problems.some(problem => pattern.test(problem)));
			expect.soft([...new Set(unexpected)], "problems noticed by openApp").toEqual([]);
			expect.soft(missing.map(String), "problems the test expected and did not happen").toEqual([]);
		}
	},
});

export type { Company, Role };
export { companies, expect, unitId };

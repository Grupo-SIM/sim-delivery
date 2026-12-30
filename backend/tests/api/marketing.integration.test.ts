import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Caller, CallOptions } from "../support/api";
import { prisma } from "../support/factories";
import { ids, listed, type Panel, startPanel } from "../support/panel";

let panel: Panel;
let superAdmin: Caller;
beforeAll(async () => {
	panel = await startPanel();
	superAdmin = await panel.api.as("superAdmin");
}, 90_000);
afterAll(() => panel?.stop());

const resolve = "GET /marketing/utm-links/resolve";
let sequence = 0;
const newPath = () => `caminho-${++sequence}`;
const link = (
	data: { destinations?: { companyId: string; unitSlug?: string; url?: string }[]; path?: string } = {},
) => {
	const { destinations = [], path = newPath() } = data;
	return prisma.utmLink.create({ data: { destinations: { create: destinations }, path, source: "ig" } });
};
const stored = (id: string) =>
	prisma.utmLink.findUnique({
		include: { destinations: { omit: { id: true, utmLinkId: true }, orderBy: { companyId: "asc" } } },
		where: { id },
	});
/** What the store of the company learns about the path; nothing arrives as an empty answer. */
const opened = async (path: string, { slug } = panel.company) =>
	(await panel.visitor.call(resolve, { query: { path, slug } })).body ?? null;
const missing = { body: { error: "UTM_LINK_NOT_FOUND" }, status: 404 };
const refusal = (error: string, status = 422) => ({ body: { error }, status });
/** Everyone else: the links belong to the platform, not to a company. */
const outsiders = (name: string, request: CallOptions = {}) =>
	panel.statuses(name, request, panel.owner, panel.manager, panel.customer);
const REFUSED = [401, 403, 403, 403];
/** Refused as a link, whoever sends it. */
const wrongLinks = () => {
	const { company, foreignUnit } = panel;
	const to = (destination: object) => ({ destinations: [{ companyId: company.id, ...destination }] });
	return [
		[{ path: "a/b/c/d/e/f/g" }, "UTM_LINK_INVALID_PATH"],
		[{ path: "com espaço" }, "UTM_LINK_INVALID_PATH"],
		[{ source: " " }, "UTM_LINK_EMPTY"],
		[to({ url: "javascript:alert(1)" }), "UTM_LINK_INVALID_URL"],
		[to({ url: "//outro.test" }), "UTM_LINK_INVALID_URL"],
		// The unit has to be of the company it is the destination of.
		[to({ unitSlug: foreignUnit.slug }), "UTM_LINK_INVALID_URL"],
	] as const;
};

describe("GET /marketing/utm-links/resolve", () => {
	test("each store opens its own destination, and the home when it has none", async () => {
		const { company, foreign, unit } = panel;
		const { path } = await link({
			destinations: [{ companyId: company.id, unitSlug: unit.slug }],
			path: `influencers/${newPath()}`,
		});
		const utms = { campaign: null, content: null, medium: null, source: "ig" };
		expect(await opened(path)).toEqual({ ...utms, unitSlug: unit.slug, url: null });
		expect(await opened(`/${path.toUpperCase()}/`)).toMatchObject({ unitSlug: unit.slug });
		expect(await opened(path, foreign)).toEqual({ ...utms, unitSlug: null, url: null });
	});

	test("an unknown path opens only the home, and the store has to be named", async () => {
		for (const path of ["nenhum", "a/../b", ""]) expect(await opened(path)).toBeNull();
		for (const query of [{ path: "x" }, { slug: panel.company.slug }, { path: "x", slug: "" }])
			expect((await panel.visitor.call(resolve, { query })).status).toBe(422);
	});
});

describe("GET /marketing/utm-links", () => {
	const list = "GET /marketing/utm-links";

	test("lists the links by path with the destination of each company", async () => {
		const { company, foreign } = panel;
		const last = await link({ path: "z/ultimo" });
		const destinations = [
			{ companyId: company.id, url: "/centro" },
			{ companyId: foreign.id, url: "https://outra.test/" },
		];
		const first = await link({ destinations, path: "a/primeiro" });
		const { body, status } = await superAdmin.call(list);
		expect(status).toBe(200);
		expect(listed(body, last, first)).toEqual(ids(first, last));
		const shown = body.find(({ id }: { id: string }) => id === first.id);
		expect(shown).toMatchObject({ path: "a/primeiro", source: "ig" });
		expect(shown.destinations).toHaveLength(2);
		expect(shown.destinations).toEqual(
			expect.arrayContaining(destinations.map(destination => ({ ...destination, unitSlug: null }))),
		);
	});

	test("only the platform sees them", async () => {
		expect(await outsiders(list)).toEqual(REFUSED);
	});
});

describe("POST /marketing/utm-links", () => {
	const add = "POST /marketing/utm-links";

	test("saves the link normalized, with the unit winning over the address", async () => {
		const { company, foreign, unit } = panel;
		const path = `Influencers/${newPath()}`;
		const body = {
			campaign: " Verao ",
			destinations: [
				{ companyId: company.id, unitSlug: unit.slug, url: "/ignorado" },
				{ companyId: foreign.id, url: "" },
			],
			path: `/${path}/`,
			source: "IG",
		};
		const created = await superAdmin.call(add, { body });
		const saved = {
			campaign: "verao",
			content: null,
			destinations: [{ companyId: company.id, unitSlug: unit.slug, url: null }],
			medium: null,
			path: path.toLowerCase(),
			source: "ig",
		};
		expect(created).toMatchObject({ body: saved, status: 200 });
		expect(await stored(created.body.id)).toMatchObject(saved);
		expect(await opened(path)).toMatchObject({ campaign: "verao", unitSlug: unit.slug });
	});

	test("a destination of a company that does not exist is refused", async () => {
		expect(
			await superAdmin.call(add, {
				body: { destinations: [{ companyId: "nao-existe", url: "/centro" }], path: newPath(), source: "ig" },
			}),
		).toMatchObject(refusal("UTM_LINK_COMPANY_NOT_FOUND", 404));
	});

	test("an invalid link, a path in use or a refused person saves nothing", async () => {
		const { path } = await link();
		const before = await prisma.utmLink.count();
		const valid = { path: newPath(), source: "ig" };
		for (const wrong of [{ path: "" }, { path: undefined }, { source: "x".repeat(201) }])
			expect((await superAdmin.call(add, { body: { ...valid, ...wrong } })).status).toBe(422);
		for (const [wrong, error] of wrongLinks())
			expect(await superAdmin.call(add, { body: { ...valid, ...wrong } })).toMatchObject(refusal(error));
		expect(await superAdmin.call(add, { body: { ...valid, path: path.toUpperCase() } })).toMatchObject(
			refusal("UTM_LINK_PATH_TAKEN", 409),
		);
		expect(await outsiders(add, { body: valid })).toEqual(REFUSED);
		expect(await prisma.utmLink.count()).toBe(before);
	});
});

describe("PATCH /marketing/utm-links/{id}", () => {
	const edit = "PATCH /marketing/utm-links/{id}";

	test("replaces the link and every destination", async () => {
		const { company, foreign } = panel;
		const { id } = await link({
			destinations: [
				{ companyId: company.id, url: "/antigo" },
				{ companyId: foreign.id, url: "/antigo" },
			],
		});
		const other = await stored((await link()).id);
		const destinations = [{ companyId: company.id, url: "https://nova.test/promo" }];
		const body = { destinations, medium: "social", path: newPath() };
		const saved = {
			destinations: [{ ...destinations[0]!, unitSlug: null }],
			medium: "social",
			path: body.path,
			source: null,
		};
		expect(await superAdmin.call(edit, { body, params: { id } })).toMatchObject({ body: saved, status: 200 });
		expect(await stored(id)).toMatchObject(saved);
		expect(await stored(other!.id)).toEqual(other);
	});

	test("an invalid link, a path in use, an unknown link or a refused person changes nothing", async () => {
		const [{ id }, { path: taken }] = [
			await link({ destinations: [{ companyId: panel.company.id, url: "/centro" }] }),
			await link(),
		];
		const before = await stored(id);
		const valid = { path: newPath(), source: "fb" };
		const change = (data: object) => superAdmin.call(edit, { body: { ...valid, ...data }, params: { id } });
		expect((await change({ path: "" })).status).toBe(422);
		for (const [wrong, error] of wrongLinks()) expect(await change(wrong)).toMatchObject(refusal(error));
		expect(await change({ path: taken })).toMatchObject(refusal("UTM_LINK_PATH_TAKEN", 409));
		expect(await superAdmin.call(edit, { body: valid, params: { id: "nenhum" } })).toMatchObject(missing);
		expect(await outsiders(edit, { body: valid, params: { id } })).toEqual(REFUSED);
		expect(await stored(id)).toEqual(before);
	});
});

describe("DELETE /marketing/utm-links/{id}", () => {
	const remove = "DELETE /marketing/utm-links/{id}";

	test("the path stops resolving", async () => {
		const [{ id, path }, kept] = [
			await link({ destinations: [{ companyId: panel.company.id, url: "/centro" }] }),
			await link(),
		];
		expect(await superAdmin.call(remove, { params: { id } })).toMatchObject({
			body: { ok: true },
			status: 200,
		});
		expect(await stored(id)).toBeNull();
		expect(await prisma.utmLinkDestination.count({ where: { utmLinkId: id } })).toBe(0);
		expect(await opened(path)).toBeNull();
		expect(await opened(kept.path)).not.toBeNull();
	});

	test("an unknown link or a refused person removes nothing", async () => {
		const { id } = await link();
		const before = await prisma.utmLink.count();
		expect(await superAdmin.call(remove, { params: { id: "nenhum" } })).toMatchObject(missing);
		expect(await outsiders(remove, { params: { id } })).toEqual(REFUSED);
		expect(await prisma.utmLink.count()).toBe(before);
	});
});

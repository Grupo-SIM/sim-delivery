import { expect, test } from "bun:test";
import { UtmLinks } from "../../src/modules/marketing/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

const links = new UtmLinks(prisma);
const path = () => `campanha/${crypto.randomUUID()}`;
const utms = { campaign: null, content: null, medium: null, source: "ig" };

test("a link opens the destination of each company, and the home where there is none", async () => {
	const [first, second, third] = [await create.company(), await create.company(), await create.company()];
	const unit = await create.unit(first);
	const link = await links.create({
		destinations: [
			{ companyId: first.id, unitSlug: unit.slug, url: "/ignorado" },
			{ companyId: second.id, url: "https://second.test/promo" },
		],
		path: `/${path().toUpperCase()}/`,
		source: "IG",
	});
	expect(link.path).toBe(link.path.toLowerCase());
	expect(await links.resolve(first.slug, link.path)).toEqual({ ...utms, unitSlug: unit.slug, url: null });
	expect(await links.resolve(second.slug, `/${link.path.toUpperCase()}`)).toEqual({
		...utms,
		unitSlug: null,
		url: "https://second.test/promo",
	});
	expect(await links.resolve(third.slug, link.path)).toEqual({ ...utms, unitSlug: null, url: null });
	expect(await links.resolve(first.slug, path())).toBeNull();
	expect(await links.resolve(first.slug, "a b")).toBeNull();
});

test("links are listed by path with their destinations", async () => {
	const company = await create.company();
	const base = path();
	await links.create({ path: `${base}/b`, source: "ig" });
	await links.create({
		destinations: [{ companyId: company.id, url: "/centro" }],
		path: `${base}/a`,
		source: "ig",
	});
	expect((await links.list()).filter(link => link.path.startsWith(base))).toMatchObject([
		{ destinations: [{ companyId: company.id, unitSlug: null, url: "/centro" }], path: `${base}/a` },
		{ destinations: [], path: `${base}/b` },
	]);
});

test("a unit of another company is refused and nothing is saved", async () => {
	const [company, other] = [await create.company(), await create.company()];
	const foreign = await create.unit(other);
	const body = {
		destinations: [{ companyId: company.id, unitSlug: foreign.slug }],
		path: path(),
		source: "ig",
	};
	await expect(links.create(body)).rejects.toThrow("UTM_LINK_INVALID_URL");
	expect(await prisma.utmLink.count({ where: { path: body.path } })).toBe(0);
});

test("editing replaces the UTMs and every destination", async () => {
	const [company, other] = [await create.company(), await create.company()];
	const { id } = await links.create({
		destinations: [
			{ companyId: company.id, url: "/antigo" },
			{ companyId: other.id, url: "/antigo" },
		],
		medium: "social",
		path: path(),
		source: "ig",
	});
	const next = path();
	await links.update(id, {
		destinations: [{ companyId: company.id, url: "/novo" }],
		path: next,
		source: "tt",
	});
	expect(await links.resolve(company.slug, next)).toEqual({
		...utms,
		source: "tt",
		unitSlug: null,
		url: "/novo",
	});
	expect(await links.resolve(other.slug, next)).toEqual({ ...utms, source: "tt", unitSlug: null, url: null });
});

test("one path belongs to one link", async () => {
	const [taken, free] = [path(), path()];
	await links.create({ path: taken, source: "ig" });
	const company = await create.company();
	const { id } = await links.create({
		destinations: [{ companyId: company.id, url: "/x" }],
		path: free,
		source: "ig",
	});
	await expect(links.create({ path: taken.toUpperCase(), source: "x" })).rejects.toThrow(
		"UTM_LINK_PATH_TAKEN",
	);
	await expect(links.update(id, { path: taken, source: "x" })).rejects.toThrow("UTM_LINK_PATH_TAKEN");
	expect(await prisma.utmLink.findUniqueOrThrow({ where: { id } })).toMatchObject({
		path: free,
		source: "ig",
	});
	expect(await links.resolve(company.slug, free)).toMatchObject({ url: "/x" });
});

test("a link that does not exist is neither edited nor deleted", async () => {
	await expect(links.update("missing", { path: path(), source: "ig" })).rejects.toThrow("UTM_LINK_NOT_FOUND");
	await expect(links.delete("missing")).rejects.toThrow("UTM_LINK_NOT_FOUND");
});

test("deleting a link stops it from resolving", async () => {
	const company = await create.company();
	const link = await links.create({
		destinations: [{ companyId: company.id, url: "/x" }],
		path: path(),
		source: "ig",
	});
	await links.delete(link.id);
	expect(await links.resolve(company.slug, link.path)).toBeNull();
	expect(await prisma.utmLinkDestination.count({ where: { utmLinkId: link.id } })).toBe(0);
});

test("a destination company that does not exist is reported as missing, not as a repeated path", async () => {
	const destinations = [{ companyId: "missing", url: "/x" }];
	await expect(links.create({ destinations, path: path(), source: "ig" })).rejects.toThrow(
		"UTM_LINK_COMPANY_NOT_FOUND",
	);
});

test("a database failure that is not a repeated path is rethrown", async () => {
	const failing = new UtmLinks({
		utmLink: {
			create: async () => {
				throw new Error("database down");
			},
		},
	} as never);
	await expect(failing.create({ destinations: [], path: path(), source: "ig" })).rejects.toThrow(
		"database down",
	);
});

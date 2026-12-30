import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import sharp from "sharp";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import { type Panel, startPanel } from "../support/panel";

let panel: Panel;
beforeAll(async () => {
	panel = await startPanel();
}, 90_000);
afterAll(() => panel?.stop());

/** Name of an upload made before names came from the content. */
const legacyName = () => `${crypto.randomUUID()}.webp`;
const asset = (company: { id: string }, data: { filename?: string; lastUsedAt?: Date } = {}) => {
	const { filename = legacyName(), ...rest } = data;
	return prisma.mediaAsset.create({
		data: { companyId: company.id, filename, url: `https://cdn.test/${filename}`, ...rest },
	});
};
const picture = (color: string, width = 40) =>
	sharp({ create: { background: color, channels: 3, height: 20, width } })
		.png()
		.toBuffer();
async function form(color: string, name = "photo.png", type = "image/png") {
	const body = new FormData();
	body.set("file", new File([await picture(color)], name, { type }));
	return body;
}
/** Puts a file in the storage, and answers whether it is still there. */
const put = async (filename: string, color = "#123456") => {
	const bytes = new Uint8Array(await picture(color, 400));
	panel.api.backend.storage.objects.set(`media/${filename}`, { bytes, type: "image/png" });
};
const kept = (filename: string) => panel.api.backend.storage.objects.has(`media/${filename}`);

describe("GET /media/gallery", () => {
	const list = "GET /media/gallery";
	const urls = (body: { items: { url: string }[] }) => body.items.map(({ url }) => url);

	test("shows the images of the company, page by page, the last used first", async () => {
		const { company, foreign, manager } = panel;
		const [first, second, third] = [
			await asset(company, { lastUsedAt: new Date("2031-01-03") }),
			await asset(company, { lastUsedAt: new Date("2031-01-02") }),
			await asset(company, { lastUsedAt: new Date("2031-01-01") }),
		];
		const strange = await asset(foreign, { lastUsedAt: new Date("2031-01-04") });
		const page = await manager.call(list, { query: { limit: 2 } });
		expect(page.status).toBe(200);
		expect(urls(page.body)).toEqual([first.url, second.url]);
		const next = await manager.call(list, { query: { cursor: page.body.nextCursor, limit: 60 } });
		expect(urls(next.body)[0]).toBe(third.url);
		expect(urls(next.body)).not.toContain(strange.url);
	});

	test("finds an image by the name of what uses it", async () => {
		const { company, manager } = panel;
		const { url } = await asset(company);
		await create.product(company, { imageUrl: url, title: "Coxinha de jaca" });
		const { body } = await manager.call(list, { query: { search: "JACA" } });
		expect(body.items).toMatchObject([{ url, usedBy: [{ name: "Coxinha de jaca", type: "product" }] }]);
	});

	test("an invalid page, nobody signed in and customers are refused", async () => {
		const { customer, manager, statuses } = panel;
		expect((await manager.call(list, { query: { limit: 0 } })).status).toBe(422);
		expect((await manager.call(list, { query: { limit: 61 } })).status).toBe(422);
		expect(await statuses(list, {}, customer)).toEqual([401, 403]);
	});
});

describe("POST /media/{asset}", () => {
	const upload = "POST /media/{asset}";
	const to = (name: string, body: unknown) => ({ body, params: { asset: name } });

	test("a manager uploads the photo of a product, stored once and shown in the gallery", async () => {
		const { company, manager } = panel;
		const { body, status } = await manager.call(upload, to("product", await form("#ff0000")));
		expect(status).toBe(200);
		const filename = body.url.split("/").at(-1);
		expect(filename).toEndWith(".webp");
		expect(kept(filename)).toBe(true);
		const find = () => prisma.mediaAsset.findMany({ where: { companyId: company.id, filename } });
		expect(await find()).toMatchObject([{ url: body.url }]);
		expect((await manager.call(upload, to("product", await form("#ff0000")))).body.url).toBe(body.url);
		expect(await find()).toHaveLength(1);
	});

	test("a manager uploads the photo of a unit and a banner", async () => {
		const { manager } = panel;
		for (const name of ["unit", "banner"]) {
			const { body, status } = await manager.call(upload, to(name, await form("#0000ff")));
			expect(status).toBe(200);
			expect(body.url).toMatch(/^https?:\/\/.*\.webp$/);
		}
	});

	test("the logo of the company keeps its bytes and is up to the owner", async () => {
		const { manager, owner } = panel;
		const before = await prisma.mediaAsset.count();
		expect((await manager.call(upload, to("logo", await form("#00ff00")))).status).toBe(403);
		expect(await prisma.mediaAsset.count()).toBe(before);
		const { body, status } = await owner.call(upload, to("logo", await form("#00ff00")));
		expect(status).toBe(200);
		const saved = panel.api.backend.storage.objects.get(`media/${body.url.split("/").at(-1)}`);
		expect(saved?.type).toBe("image/png");
		expect(Buffer.from(saved!.bytes).equals(await picture("#00ff00"))).toBe(true);
	});

	test("an invalid image or unsupported type is refused with its own code", async () => {
		const { manager } = panel;
		const invalid = new FormData();
		invalid.set("file", new File(["not an image"], "falsa.png", { type: "image/png" }));
		expect(await manager.call(upload, { body: invalid, params: { asset: "product" } })).toMatchObject({
			body: { error: "INVALID_IMAGE" },
			status: 422,
		});
		const unsupported = new FormData();
		unsupported.set("file", new File(["texto"], "nota.txt", { type: "text/plain" }));
		expect(await manager.call(upload, { body: unsupported, params: { asset: "product" } })).toMatchObject({
			body: { error: "UNSUPPORTED_MEDIA_TYPE" },
			status: 422,
		});
	});

	test("no file, an unknown destination or a refused person stores nothing", async () => {
		const { attendant, customer, manager, statuses } = panel;
		const count = () =>
			Promise.all([prisma.mediaAsset.count(), panel.api.backend.storage.objects.size] as const);
		const before = await count();
		expect((await manager.call(upload, to("product", new FormData()))).status).toBe(422);
		expect((await manager.call(upload, to("invoice", await form("#0000ff")))).status).toBe(422);
		const photo = await form("#0000ff");
		expect(await statuses(upload, to("product", photo), attendant, customer)).toEqual([401, 403, 403]);
		expect(await count()).toEqual(before);
	});
});

describe("GET /media/{filename}", () => {
	const show = "GET /media/{filename}";

	test("anyone is sent to the file, and to a smaller copy when a width is given", async () => {
		const { visitor } = panel;
		const filename = legacyName();
		await put(filename);
		const full = await visitor.call(show, { params: { filename } });
		expect(full.status).toBe(302);
		expect(full.response.headers.get("location")).toContain(`/${filename}?`);
		const small = await visitor.call(show, { params: { filename }, query: { width: 90 } });
		const location = small.response.headers.get("location")!;
		expect(location).toContain(filename.replace(".webp", "-w96.webp"));
		expect(small.response.headers.get("cache-control")).toContain("max-age");
		const copy = await sharp(await (await fetch(location)).arrayBuffer()).metadata();
		expect(copy).toMatchObject({ format: "webp", width: 96 });
	});

	test("a missing original still answers with its own address, and other names are refused", async () => {
		const { visitor } = panel;
		const filename = legacyName();
		const { response, status } = await visitor.call(show, { params: { filename }, query: { width: 200 } });
		expect(status).toBe(302);
		expect(response.headers.get("location")).toContain(`/${filename}?`);
		for (const name of ["secret.txt", "../../env", `${crypto.randomUUID()}.svg`])
			expect((await visitor.call(show, { params: { filename: name } })).status).toBe(422);
		expect((await visitor.call(show, { params: { filename }, query: { width: 5 } })).status).toBe(422);
	});
});

describe("DELETE /media/{asset}/{filename}", () => {
	const remove = "DELETE /media/{asset}/{filename}";
	const of = (filename: string, name = "product") => ({ params: { asset: name, filename } });

	test("an old upload leaves the gallery and the storage, with its smaller copies", async () => {
		const { company, manager } = panel;
		const { filename, id } = await asset(company);
		const copy = filename.replace(".webp", "-w96.webp");
		await Promise.all([put(filename), put(copy)]);
		expect((await manager.call(remove, of(filename))).status).toBe(200);
		expect(await prisma.mediaAsset.findUnique({ where: { id } })).toBeNull();
		expect([kept(filename), kept(copy)]).toEqual([false, false]);
	});

	test("a file named after its content may be shared, so it stays", async () => {
		const { company, manager } = panel;
		const { body } = await manager.call("POST /media/{asset}", {
			body: await form("#abcdef"),
			params: { asset: "product" },
		});
		const filename = body.url.split("/").at(-1);
		expect((await manager.call(remove, of(filename))).status).toBe(200);
		expect(kept(filename)).toBe(true);
		expect(await prisma.mediaAsset.count({ where: { companyId: company.id, filename } })).toBe(1);
	});

	test("a file still used by another record of the same company stays in storage", async () => {
		const { company, manager } = panel;
		const { filename, id } = await asset(company);
		await create.product(company, { imageUrl: `https://cdn.test/${filename}` });
		await put(filename);
		expect((await manager.call(remove, of(filename))).status).toBe(200);
		expect(kept(filename)).toBe(true);
		expect(await prisma.mediaAsset.findUnique({ where: { id } })).toBeNull();
	});

	test("an invalid name or a refused person removes nothing", async () => {
		const { attendant, company, manager, statuses } = panel;
		const { filename } = await asset(company);
		await put(filename);
		expect((await manager.call(remove, of("logo.png"))).status).toBe(422);
		expect(await statuses(remove, of(filename), attendant)).toEqual([401, 403]);
		expect((await manager.call(remove, of(filename, "logo"))).status).toBe(403);
		expect(kept(filename)).toBe(true);
		expect(await prisma.mediaAsset.count({ where: { filename } })).toBe(1);
	});

	test("the file of another company stays, registered or only used there", async () => {
		const { foreign, manager } = panel;
		const registered = await asset(foreign);
		const used = legacyName();
		await create.product(foreign, { imageUrl: `https://cdn.test/${used}` });
		for (const filename of [registered.filename, used]) {
			await put(filename);
			expect((await manager.call(remove, of(filename))).status).toBe(200);
			expect(kept(filename)).toBe(true);
		}
		expect(await prisma.mediaAsset.count({ where: { id: registered.id } })).toBe(1);
	});
});

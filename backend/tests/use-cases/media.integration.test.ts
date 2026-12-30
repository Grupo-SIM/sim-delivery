import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { variantFilenames } from "../../src/modules/media/services/ImageVariants";
import {
	ListMediaGallery,
	RegisterMediaAsset,
	RemoveMediaAsset,
	SweepUnusedMedia,
	startUnusedMediaSweep,
} from "../../src/modules/media/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

let company: Awaited<ReturnType<typeof create.company>>;
let other: typeof company;
beforeEach(async () => {
	// The cleaning looks at every company.
	await prisma.mediaAsset.deleteMany();
	company = await create.company();
	other = await create.company();
});

const filename = () => `${crypto.randomUUID()}.webp`;
const url = (name: string, origin = "https://cdn.test/media") => `${origin}/${name}`;
const DAY = 24 * 60 * 60 * 1000;
const asset = (owner: { id: string }, name: string, data = {}) =>
	prisma.mediaAsset.create({ data: { companyId: owner.id, filename: name, url: url(name), ...data } });
const assets = (owner: { id: string }) => prisma.mediaAsset.findMany({ where: { companyId: owner.id } });

describe("registering images", () => {
	const register = new RegisterMediaAsset(prisma);
	const remove = new RemoveMediaAsset(prisma);

	test("the same image again goes back to the top and is no longer marked as unused", async () => {
		const name = filename();
		await asset(company, name, { lastUsedAt: new Date(0), unusedSince: new Date(0) });
		await register.execute(company.id, `${url(name, "https://new.test")}?v=2#x`);
		const [row, ...rest] = await assets(company);
		expect(rest).toEqual([]);
		expect(row).toMatchObject({ filename: name, unusedSince: null, url: `https://new.test/${name}?v=2#x` });
		expect(row!.lastUsedAt.getTime()).toBeGreaterThan(0);
	});

	test("without a company or a file name nothing is registered", async () => {
		const before = await prisma.mediaAsset.count();
		await register.execute(null, url(filename()));
		await register.execute(company.id, "https://cdn.test/");
		expect(await prisma.mediaAsset.count()).toBe(before);
	});

	test("removing takes the image only from the gallery of that company", async () => {
		const name = filename();
		await register.execute(company.id, url(name));
		await register.execute(other.id, url(name));
		expect(await remove.execute(null, name)).toBe(false);
		expect(await assets(company)).toHaveLength(1);
		expect(await remove.execute(company.id, name)).toBe(false);
		expect([(await assets(company)).length, (await assets(other)).length]).toEqual([0, 1]);
	});

	test("the file stays while any registration or record of any company uses it", async () => {
		const [own, pasted, free] = [filename(), filename(), filename()];
		await create.product(company, { imageUrl: url(own) });
		await create.product(other, { imageUrl: url(pasted) });
		expect(await remove.execute(company.id, own)).toBe(false);
		expect(await remove.execute(company.id, pasted)).toBe(false);
		expect(await remove.execute(company.id, free)).toBe(true);
	});
});

describe("gallery", () => {
	const gallery = new ListMediaGallery(prisma);

	test("joins uploads and pasted links, says who uses them and hides other companies", async () => {
		const [used, free, external] = [filename(), filename(), url("foto.png", "https://site.test")];
		await asset(company, used, { lastUsedAt: new Date("2030-01-02") });
		await asset(company, free, { lastUsedAt: new Date("2030-01-01") });
		await asset(other, filename());
		// Same file through another address still counts as the uploaded one.
		await create.product(company, { imageUrl: url(used, "https://api.test"), title: "Bolo" });
		await create.product(company, { imageUrl: external, title: "Suco" });
		await create.product(other, { imageUrl: url("segredo.png") });

		const { items, nextCursor } = await gallery.execute(company.id, {});
		expect(items.map(item => [item.url, item.usedBy])).toEqual([
			[url(used), [{ context: null, name: "Bolo", type: "product" }]],
			[url(free), []],
			[external, [{ context: null, name: "Suco", type: "product" }]],
		]);
		expect(nextCursor).toBeNull();
		expect(items[0]!.lastUsedAt).toBe("2030-01-02T00:00:00.000Z");
		expect(await gallery.execute(null, {})).toEqual({ items: [], nextCursor: null });
	});

	test("search finds the record or the product of an option, treating % and _ as text", async () => {
		const [cake, option] = [filename(), filename()];
		await asset(company, cake);
		await asset(company, option);
		await create.product(company, { imageUrl: url(cake), title: "Bolo 50%_off" });
		await prisma.optionGroup.create({
			data: {
				maxSelect: 1,
				name: "Sabores",
				options: { create: { imageUrl: url(option), name: "Queijo" } },
				priceRule: "sum",
				productId: (await create.product(company, { title: "Pastel" })).id,
			},
		});
		const search = async (text: string) =>
			(await gallery.execute(company.id, { search: text })).items.map(item => item.url);
		expect(await search(" bolo ")).toEqual([url(cake)]);
		expect(await search("0%_o")).toEqual([url(cake)]);
		expect(await search("b%o")).toEqual([]);
		expect(await search("queijo")).toEqual([url(option)]);
		expect(await search("PASTEL")).toEqual([url(option)]);
		expect(await search("   ")).toHaveLength(2);
	});

	test("pages do not repeat nor skip images, even with equal dates", async () => {
		const names = Array.from({ length: 5 }, filename);
		for (const name of names)
			await asset(company, name, { lastUsedAt: new Date("2030-01-01T00:00:00.123Z") });
		const seen: string[] = [];
		let cursor: string | undefined;
		const sizes: number[] = [];
		do {
			const page = await gallery.execute(company.id, { cursor, limit: 2 });
			seen.push(...page.items.map(item => item.url));
			sizes.push(page.items.length);
			cursor = page.nextCursor ?? undefined;
		} while (cursor);
		expect(sizes).toEqual([2, 2, 1]);
		expect(seen.sort()).toEqual(names.map(name => url(name)).sort());
	});

	test("an invalid cursor starts from the beginning", async () => {
		await asset(company, filename());
		const encode = (text: string) => Buffer.from(text).toString("base64url");
		for (const cursor of ["?", encode("2030-01-01"), encode("ontem|id")])
			expect((await gallery.execute(company.id, { cursor })).items).toHaveLength(1);
	});
});

describe("cleaning unused images", () => {
	const deleted: string[] = [];
	const storage = {
		deleteFile: async (name: string) => {
			deleted.push(name);
		},
	};
	const sweep = new SweepUnusedMedia(prisma, storage);
	const old = () => ({ unusedSince: new Date(Date.now() - 8 * DAY) });
	const { error: logError } = console;
	afterEach(() => {
		deleted.length = 0;
		console.error = logError;
	});

	test("an image without use is first marked, and deleted only after the period", async () => {
		const [unused, used] = [filename(), filename()];
		await asset(company, unused);
		await asset(company, used);
		await create.product(company, { imageUrl: url(used) });
		const start = new Date("2030-01-01");
		expect(await sweep.execute(start)).toEqual({ deleted: 0, marked: 1 });
		expect(await sweep.execute(new Date(start.getTime() + 7 * DAY))).toEqual({ deleted: 0, marked: 0 });
		expect(await assets(company)).toHaveLength(2);
		expect(await sweep.execute(new Date(start.getTime() + 7 * DAY + 1))).toEqual({ deleted: 1, marked: 0 });
		expect((await assets(company)).map(row => row.filename)).toEqual([used]);
		expect(deleted).toEqual([unused, ...variantFilenames(unused)]);
	});

	test("an image used again is unmarked, and use by another company does not count", async () => {
		const name = filename();
		await asset(company, name, old());
		await asset(other, name);
		await create.product(company, { imageUrl: url(name) });
		await sweep.execute();
		expect(await assets(company)).toMatchObject([{ unusedSince: null }]);
		expect((await assets(other))[0]!.unusedSince).toBeDate();
	});

	test("the file stays while another company registers or uses it", async () => {
		const [registered, used] = [filename(), filename()];
		await asset(company, registered, old());
		await asset(company, used, old());
		await asset(other, registered);
		await create.product(other, { imageUrl: url(used) });
		expect((await sweep.execute()).deleted).toBe(2);
		expect(await assets(company)).toEqual([]);
		expect(deleted).toEqual([]);
	});

	test("an image inside a template or an avatar is kept", async () => {
		const [template, avatar] = [filename(), filename()];
		await asset(company, template, old());
		await asset(company, avatar, old());
		await prisma.company.update({
			data: { receiptTemplate: { logo: url(template) } },
			where: { id: company.id },
		});
		await create.staff(company, "owner", { image: url(avatar) });
		expect((await sweep.execute()).deleted).toBe(0);
		expect(await assets(company)).toHaveLength(2);
	});

	test("a storage failure in one image does not stop the others", async () => {
		const errors: unknown[] = [];
		console.error = (...args: unknown[]) => errors.push(args[0]);
		const [broken, fine] = [filename(), filename()];
		await asset(company, broken, { unusedSince: new Date(0) });
		await asset(company, fine, old());
		const failing = {
			deleteFile: async (name: string) => {
				if (name === broken || name.includes("-w")) throw new Error("storage");
				deleted.push(name);
			},
		};
		expect((await new SweepUnusedMedia(prisma, failing).execute()).deleted).toBe(1);
		expect(deleted).toEqual([fine]);
		expect(errors).toEqual([`Failed to delete unused media ${broken}`]);
	});

	describe("schedule", () => {
		const configured = process.env.MEDIA_UNUSED_RETENTION_DAYS;
		afterEach(() => {
			if (configured === undefined) delete process.env.MEDIA_UNUSED_RETENTION_DAYS;
			else process.env.MEDIA_UNUSED_RETENTION_DAYS = configured;
		});
		const until = async (done: () => boolean | Promise<boolean>) => {
			for (let attempt = 0; attempt < 100 && !(await done()); attempt++) await Bun.sleep(20);
		};

		test("zero days or an invalid value turns the cleaning off", async () => {
			await asset(company, filename(), old());
			const timer = spyOn(globalThis, "setInterval");
			for (const days of ["0", "-1", "sete"]) {
				process.env.MEDIA_UNUSED_RETENTION_DAYS = days;
				startUnusedMediaSweep(prisma, storage)();
			}
			expect(timer).not.toHaveBeenCalled();
			timer.mockRestore();
			expect(await assets(company)).toHaveLength(1);
		});

		test("runs at once with the configured period", async () => {
			process.env.MEDIA_UNUSED_RETENTION_DAYS = "10";
			const [kept, expired] = [filename(), filename()];
			await asset(company, kept, old());
			await asset(company, expired, { unusedSince: new Date(Date.now() - 11 * DAY) });
			const stop = startUnusedMediaSweep(prisma, storage);
			await until(async () => (await assets(company)).length === 1);
			stop();
			expect((await assets(company)).map(row => row.filename)).toEqual([kept]);
		});

		test("a database failure is logged and does not bring the server down", async () => {
			delete process.env.MEDIA_UNUSED_RETENTION_DAYS;
			const errors: unknown[] = [];
			console.error = (...args: unknown[]) => errors.push(args[0]);
			const offline = { $executeRawUnsafe: () => Promise.reject(new Error("offline")) };
			startUnusedMediaSweep(offline as unknown as typeof prisma, storage)();
			await until(() => errors.length > 0);
			expect(errors).toEqual(["Failed to sweep unused media"]);
		});
	});
});

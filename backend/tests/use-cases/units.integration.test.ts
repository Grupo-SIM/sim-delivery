import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { setFeeModeSource } from "../../src/modules/platformFees/companyFeeMode";
import {
	CreateUnit,
	DeleteUnit,
	GetUnitHours,
	ListDeliveryZones,
	ListPublicMenu,
	ListPublicUnits,
	ListUnitNeighborhoods,
	ListUnits,
	SetDeliveryZones,
	SetUnitHours,
	SetUnitNeighborhoods,
	SimulateFreight,
	UnitWhatsApp,
	UpdateUnit,
} from "../../src/modules/units/useCases";
import { decryptSimpaySecret } from "../../src/shared/infra/simpay-secrets";
import { WahaClient, type WahaSessionInfo } from "../../src/shared/infra/whatsapp";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

let company: Awaited<ReturnType<typeof create.company>>;
let other: typeof company;
let unit: Awaited<ReturnType<typeof create.unit>>;
beforeEach(async () => {
	setFeeModeSource({
		companyFees: async () => ({
			costs: [],
			disabledLanes: [],
			lanes: [],
			mode: "ADDITIVE_ONLY" as const,
			version: "1",
		}),
	});
	company = await create.company();
	other = await create.company();
	unit = await create.unit(company);
});
afterEach(() => {
	setSystemTime();
	setFeeModeSource(null);
});

const find = (id = unit.id) => prisma.unit.findUnique({ where: { id } });
const notFound = { message: "UNIT_NOT_FOUND" };

describe("managing units", () => {
	test("a unit is created in the company, with its Meta token encrypted and never returned", async () => {
		const created = await new CreateUnit(prisma).execute(company.id, {
			cnpj: create.cnpj(),
			metaCapiToken: " segredo ",
			metaPixelId: " 123 ",
			name: "Boa Viagem",
		});
		expect(created).toMatchObject({ hasMetaCapiToken: true, metaPixelId: "123", slug: "boa-viagem" });
		expect(created).not.toHaveProperty("metaCapiToken");
		const saved = await find(created.id);
		expect(saved?.companyId).toBe(company.id);
		expect(saved?.metaCapiToken).not.toContain("segredo");
		expect(decryptSimpaySecret(saved!.metaCapiToken!)).toBe("segredo");
	});

	test("blank document, pixel and token mean none", async () => {
		const useCase = new CreateUnit(prisma);
		const empty = { cnpj: null, hasMetaCapiToken: false, metaPixelId: null };
		expect(await useCase.execute(company.id, { name: "A" })).toMatchObject(empty);
		expect(
			await useCase.execute(company.id, { cnpj: "", metaCapiToken: " ", metaPixelId: " ", name: "B" }),
		).toMatchObject(empty);
		expect(
			await useCase.execute(company.id, { cnpj: null, metaCapiToken: null, metaPixelId: null, name: "C" }),
		).toMatchObject(empty);
	});

	test("an invalid document and an account without a company create nothing", async () => {
		const useCase = new CreateUnit(prisma);
		await expect(useCase.execute(company.id, { cnpj: "11222333000180", name: "A" })).rejects.toMatchObject({
			message: "INVALID_CNPJ",
		});
		await expect(useCase.execute(null, { name: "A" })).rejects.toMatchObject({ message: "NO_COMPANY" });
		expect(await prisma.unit.count({ where: { companyId: company.id } })).toBe(1);
	});

	test("editing keeps the omitted fields, and blank clears the document, pixel and token", async () => {
		const useCase = new UpdateUnit(prisma);
		const cnpj = create.cnpj();
		const updated = await useCase.execute(company.id, unit.id, {
			cnpj,
			metaCapiToken: "segredo",
			metaPixelId: "123",
			name: "Casa Forte",
		});
		expect(updated).toMatchObject({ cnpj, hasMetaCapiToken: true, metaPixelId: "123", slug: "casa-forte" });
		expect(updated).not.toHaveProperty("metaCapiToken");
		expect(decryptSimpaySecret((await find())!.metaCapiToken!)).toBe("segredo");
		expect(await useCase.execute(company.id, unit.id, { deliveryFee: 700 })).toMatchObject({
			cnpj,
			deliveryFee: 700,
			hasMetaCapiToken: true,
			metaPixelId: "123",
			slug: "casa-forte",
		});
		expect(
			await useCase.execute(company.id, unit.id, { cnpj: "", metaCapiToken: " ", metaPixelId: "" }),
		).toMatchObject({ cnpj: null, hasMetaCapiToken: false, metaPixelId: null });
	});

	test("an invalid document and another company change nothing", async () => {
		const useCase = new UpdateUnit(prisma);
		await expect(
			useCase.execute(company.id, unit.id, { cnpj: "11222333000180", name: "X" }),
		).rejects.toMatchObject({ message: "INVALID_CNPJ" });
		await expect(useCase.execute(other.id, unit.id, { name: "X" })).rejects.toMatchObject(notFound);
		expect(await find()).toEqual(unit);
		expect(await useCase.execute(null, unit.id, { name: "Plataforma" })).toMatchObject({
			name: "Plataforma",
		});
	});

	test("a unit with orders is only deactivated; without them it is deleted", async () => {
		const useCase = new DeleteUnit(prisma);
		const empty = await create.unit(company);
		const order = await create.order({ customer: await create.customer(company), unit });
		await expect(useCase.execute(other.id, unit.id)).rejects.toMatchObject(notFound);
		expect(await find()).toMatchObject({ active: true });
		await useCase.execute(company.id, unit.id);
		await useCase.execute(null, empty.id);
		expect(await find()).toMatchObject({ active: false });
		expect(await prisma.order.count({ where: { id: order.id } })).toBe(1);
		expect(await find(empty.id)).toBeNull();
	});

	test("the panel lists paused units first, without the token, and flags the missing document", async () => {
		await prisma.unit.update({ data: { metaCapiToken: "cifrado" }, where: { id: unit.id } });
		const paused = await create.unit(company, { active: false, cnpj: null, isOpenManual: false });
		await create.unit(other);
		const useCase = new ListUnits(prisma);
		const listed = await useCase.execute(company.id, "owner", "any");
		expect(listed).toMatchObject([
			{ hasMetaCapiToken: false, id: paused.id, incomplete: true, isOpenNow: false },
			{ hasMetaCapiToken: true, id: unit.id, incomplete: false, isOpenNow: true },
		]);
		expect(listed[1]).not.toHaveProperty("metaCapiToken");
		await prisma.company.update({ data: { cnpjSource: "COMPANY" }, where: { id: company.id } });
		expect((await useCase.execute(company.id)).map(row => row.incomplete)).toEqual([false, false]);
	});

	test("staff list only their units, and the platform lists all", async () => {
		const [second, foreign] = [await create.unit(company), await create.unit(other)];
		const manager = await create.staff(company, "manager", { units: [second] });
		const useCase = new ListUnits(prisma);
		expect((await useCase.execute(company.id, "manager", manager.id)).map(row => row.id)).toEqual([
			second.id,
		]);
		expect((await useCase.execute(null, "superAdmin", "any")).map(row => row.id)).toEqual(
			expect.arrayContaining([unit.id, foreign.id]),
		);
	});
});

describe("hours, zones and neighborhoods of a unit", () => {
	test("another company and an account without one reach none of them", async () => {
		const zone = { fee: 500, radiusKm: 3 };
		const closed = { closed: true, closesAt: null, opensAt: null, weekday: 1 };
		for (const companyId of [other.id, null])
			for (const attempt of [
				() => new GetUnitHours(prisma).execute(companyId, unit.id),
				() => new SetUnitHours(prisma).execute(companyId, unit.id, [closed]),
				() => new ListDeliveryZones(prisma).execute(companyId, unit.id),
				() => new SetDeliveryZones(prisma).execute(companyId, unit.id, [zone]),
				() => new ListUnitNeighborhoods(prisma).execute(companyId, unit.id),
				() => new SetUnitNeighborhoods(prisma).execute(companyId, unit.id, []),
			])
				await expect(attempt()).rejects.toMatchObject(notFound);
		expect(await prisma.deliveryZone.count({ where: { unitId: unit.id } })).toBe(0);
		expect(await prisma.unitHours.count({ where: { unitId: unit.id } })).toBe(0);
	});

	test("the submitted weekdays are replaced and the others stay", async () => {
		const day = (weekday: number, opensAt: string | null, closesAt: string | null) => ({
			closed: opensAt === null,
			closesAt,
			opensAt,
			weekday,
		});
		const set = new SetUnitHours(prisma);
		await set.execute(company.id, unit.id, [day(2, "09:00", "18:00"), day(1, "08:00", "12:00")]);
		const saved = await set.execute(company.id, unit.id, [day(1, null, null)]);
		expect(saved).toMatchObject([day(1, null, null), day(2, "09:00", "18:00")]);
		expect(await new GetUnitHours(prisma).execute(company.id, unit.id)).toEqual(saved);
	});

	test("zones are replaced as a whole, nearest first, and never repeat a radius", async () => {
		const set = new SetDeliveryZones(prisma);
		const list = new ListDeliveryZones(prisma);
		await set.execute(company.id, unit.id, [{ fee: 1, radiusKm: 1 }]);
		const saved = await set.execute(company.id, unit.id, [
			{ fee: 900, radiusKm: 8 },
			{ etaMaxMinutes: 30, etaMinMinutes: 20, fee: 500, radiusKm: 3 },
		]);
		expect(saved).toMatchObject([
			{ etaMaxMinutes: 30, etaMinMinutes: 20, fee: 500, radiusKm: 3 },
			{ fee: 900, radiusKm: 8 },
		]);
		await expect(
			set.execute(company.id, unit.id, [
				{ fee: 1, radiusKm: 2 },
				{ fee: 2, radiusKm: 2 },
			]),
		).rejects.toMatchObject({ message: "DUPLICATE_ZONE_RADIUS" });
		expect(await list.execute(company.id, unit.id)).toEqual(saved);
		expect(await set.execute(company.id, unit.id, [])).toEqual([]);
	});

	test("neighborhoods are replaced, an excluded one has no fee or time, and the last repetition wins", async () => {
		const city = `Cidade ${crypto.randomUUID()}`;
		await prisma.unit.update({ data: { city }, where: { id: unit.id } });
		const [a, b, far] = await Promise.all(
			[
				{ city, name: "A" },
				{ city, name: "B" },
				{ city: `Longe ${city}`, name: "C" },
			].map(data => prisma.neighborhood.create({ data: { ...data, state: "PE" } })),
		);
		const set = new SetUnitNeighborhoods(prisma);
		const list = new ListUnitNeighborhoods(prisma);
		const row = (neighborhoodId: string, data = {}) => ({ fee: 500, neighborhoodId, ...data });

		await set.execute(company.id, unit.id, [
			row(a!.id),
			row(b!.id, { etaMaxMinutes: 30, etaMinMinutes: 20, excluded: true }),
			row(a!.id, { etaMaxMinutes: 40, etaMinMinutes: 25, fee: 800 }),
		]);
		const saved = await list.execute(company.id, unit.id);
		expect(saved).toHaveLength(2);
		expect(saved).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					etaMaxMinutes: 40,
					etaMinMinutes: 25,
					excluded: false,
					fee: 800,
					neighborhoodId: a!.id,
				}),
				expect.objectContaining({
					etaMaxMinutes: null,
					etaMinMinutes: null,
					excluded: true,
					fee: 0,
					neighborhoodId: b!.id,
				}),
			]),
		);

		// Another city is refused, unless the unit already serves that neighborhood.
		await expect(set.execute(company.id, unit.id, [row(a!.id), row(far!.id)])).rejects.toMatchObject({
			message: "NEIGHBORHOOD_NOT_FOUND",
		});
		expect(await list.execute(company.id, unit.id)).toEqual(saved);
		await prisma.unitNeighborhood.create({ data: { fee: 1, neighborhoodId: far!.id, unitId: unit.id } });
		expect(await set.execute(company.id, unit.id, [row(far!.id)])).toMatchObject([
			{ etaMaxMinutes: null, etaMinMinutes: null, fee: 500, neighborhoodId: far!.id },
		]);
	});

	test("a unit without an address accepts no neighborhood", async () => {
		const homeless = await create.unit(company, { city: null, state: null });
		const existing = await prisma.neighborhood.create({
			data: { city: crypto.randomUUID(), name: "A", state: "PE" },
		});
		await expect(
			new SetUnitNeighborhoods(prisma).execute(company.id, homeless.id, [
				{ fee: 1, neighborhoodId: existing.id },
			]),
		).rejects.toMatchObject({ message: "NEIGHBORHOOD_NOT_FOUND" });
	});
});

describe("freight", () => {
	const useCase = new SimulateFreight(prisma);
	const STORE = { latitude: -8.05, longitude: -34.9 };
	const NEAR = { latitude: -8.051, longitude: -34.901 };
	const FAR = { latitude: -9, longitude: -36 };
	const outOfRange = { message: "OUT_OF_DELIVERY_RANGE" };
	const configure = (data: Parameters<typeof prisma.unit.update>[0]["data"]) =>
		prisma.unit.update({ data, where: { id: unit.id } });
	const simulate = (address: object = {}) =>
		useCase.execute({ slug: company.slug, unitId: unit.id, ...address });

	test("by distance, the nearest zone that covers the address sets fee and time", async () => {
		await configure({
			...STORE,
			deliveryEtaMaxMinutes: 60,
			deliveryEtaMinMinutes: 40,
			deliveryFee: 999,
			deliveryZones: {
				create: [
					{ fee: 800, radiusKm: 500 },
					{ etaMaxMinutes: 30, etaMinMinutes: 20, fee: 500, radiusKm: 3 },
				],
			},
		});
		expect(await simulate(NEAR)).toMatchObject({ deliveryFee: 500, etaMaxMinutes: 30, etaMinMinutes: 20 });
		const far = await simulate(FAR);
		// A zone without its own time uses the unit's.
		expect(far).toMatchObject({ deliveryFee: 800, etaMaxMinutes: 60, etaMinMinutes: 40 });
		expect(far.distanceKm).toBeGreaterThan(100);
	});

	test("outside every zone the flat fee applies, or the delivery is refused", async () => {
		await configure({ ...STORE, deliveryFee: 999, deliveryZones: { create: [{ fee: 500, radiusKm: 3 }] } });
		expect(await simulate(FAR)).toMatchObject({ deliveryFee: 999, etaMaxMinutes: undefined });
		// Without coordinates of the customer the distance is unknown.
		expect(await simulate()).toMatchObject({ deliveryFee: 999, distanceKm: undefined });
		await configure({ deliveryFeeFallbackEnabled: false });
		await expect(simulate(FAR)).rejects.toMatchObject(outOfRange);
		await expect(simulate()).rejects.toMatchObject(outOfRange);
		expect((await simulate(NEAR)).deliveryFee).toBe(500);
	});

	test("by neighborhood, own fee wins, excluded is always refused and the rest pays the flat fee", async () => {
		const row = (name: string, data: object) => ({
			fee: 0,
			...data,
			neighborhood: { create: { city: `Cidade ${unit.id}`, name, state: "PE" } },
		});
		await configure({
			deliveryEtaMaxMinutes: 60,
			deliveryEtaMinMinutes: 40,
			deliveryFee: 999,
			neighborhoodDeliveryEnabled: true,
			neighborhoods: {
				create: [
					row("Boa Vista", { etaMaxMinutes: 30, etaMinMinutes: 20, fee: 600 }),
					row("Derby", { fee: 700 }),
					row("Ibura", { excluded: true }),
				],
			},
		});
		expect(await simulate({ neighborhood: "boa vista" })).toEqual({
			deliveryFee: 600,
			etaMaxMinutes: 30,
			etaMinMinutes: 20,
			neighborhood: "Boa Vista",
		});
		expect(await simulate({ neighborhood: "Derby" })).toMatchObject({ deliveryFee: 700, etaMaxMinutes: 60 });
		expect(await simulate({ neighborhood: "Pina" })).toEqual({
			deliveryFee: 999,
			etaMaxMinutes: 60,
			etaMinMinutes: 40,
		});
		await expect(simulate({ neighborhood: "Ibura" })).rejects.toMatchObject(outOfRange);
		await configure({
			deliveryEtaMaxMinutes: null,
			deliveryEtaMinMinutes: null,
			deliveryFeeFallbackEnabled: false,
		});
		await expect(simulate({ neighborhood: "Pina" })).rejects.toMatchObject(outOfRange);
		expect(await simulate({ neighborhood: "Derby" })).toEqual({
			deliveryFee: 700,
			etaMaxMinutes: undefined,
			etaMinMinutes: undefined,
			neighborhood: "Derby",
		});
	});

	test("an inactive or incomplete unit does not deliver", async () => {
		await configure({ cnpj: null });
		await expect(simulate()).rejects.toMatchObject(notFound);
		// When the company's own document is used, the unit does not need one.
		await prisma.company.update({ data: { cnpjSource: "COMPANY" }, where: { id: company.id } });
		expect(await simulate()).toMatchObject({ deliveryFee: 0 });
		await configure({ active: false });
		await expect(simulate()).rejects.toMatchObject(notFound);
	});

	test("the unit must belong to the store being visited", async () => {
		await expect(useCase.execute({ slug: other.slug, unitId: unit.id })).rejects.toMatchObject(notFound);
		await expect(useCase.execute({ slug: "missing", unitId: unit.id })).rejects.toMatchObject({
			message: "NO_COMPANY",
		});
	});
});

describe("units shown to customers", () => {
	const useCase = new ListPublicUnits(prisma);

	test("only active, complete units of that company, oldest first", async () => {
		const second = await create.unit(company);
		await create.unit(company, { active: false });
		const incomplete = await create.unit(company, { cnpj: null });
		await create.unit(other);
		expect((await useCase.execute(company.slug)).map(row => row.id)).toEqual([unit.id, second.id]);
		// When the company's own document is used, the unit does not need one.
		await prisma.company.update({ data: { cnpjSource: "COMPANY" }, where: { id: company.id } });
		expect((await useCase.execute(company.slug)).map(row => row.id)).toEqual([
			unit.id,
			second.id,
			incomplete.id,
		]);
		expect(await useCase.execute(undefined)).toEqual([]);
		expect(await useCase.execute("missing")).toEqual([]);
	});

	test("shows opening hours, banners, promotions and the connected WhatsApp when there is no other", async () => {
		await prisma.unit.update({
			data: {
				bannerLinks: ["/promo"],
				bannerUrls: ["https://cdn.test/1.png", "https://cdn.test/2.png"],
				hours: { create: { closesAt: "18:00", opensAt: "09:00", weekday: 1 } },
				promotionalImages: {
					create: ["Segunda", "Primeira"].map((title, index) => ({
						position: 1 - index,
						promotionalImage: {
							create: { companyId: company.id, imageUrl: "https://cdn.test/p.png", title },
						},
					})),
				},
				whatsApp: null,
				whatsAppConnection: {
					create: { companyId: company.id, connectedPhone: "+5581911111111", sessionName: unit.id },
				},
			},
			where: { id: unit.id },
		});
		const [shown] = await useCase.execute(company.slug);
		expect(shown).toMatchObject({
			bannerLinks: ["/promo", ""],
			hours: [{ closed: false, closesAt: "18:00", opensAt: "09:00", weekday: 1 }],
			isOpenNow: true,
			neighborhoodDelivery: null,
			ratingAverage: null,
			ratingCount: 0,
			whatsApp: "+5581911111111",
		});
		expect(shown!.promotionalImages.map(image => image.title)).toEqual(["Primeira", "Segunda"]);
		await prisma.unit.update({ data: { whatsApp: "+5581922222222" }, where: { id: unit.id } });
		expect((await useCase.execute(company.slug))[0]!.whatsApp).toBe("+5581922222222");
		await prisma.unit.update({
			data: { whatsApp: null, whatsAppConnection: { delete: true } },
			where: { id: unit.id },
		});
		expect((await useCase.execute(company.slug))[0]!.whatsApp).toBeNull();
	});

	test("points are on only when the company and the unit enable them", async () => {
		const enabled = async (inCompany: boolean, inUnit: boolean) => {
			await prisma.company.update({ data: { loyaltyEnabled: inCompany }, where: { id: company.id } });
			await prisma.unit.update({ data: { loyaltyEnabled: inUnit }, where: { id: unit.id } });
			return (await useCase.execute(company.slug))[0]!.loyaltyEnabled;
		};
		expect([await enabled(true, false), await enabled(false, true), await enabled(true, true)]).toEqual([
			false,
			false,
			true,
		]);
	});

	test("the rating of a unit averages only its own orders", async () => {
		const second = await create.unit(company);
		const customer = await create.customer(company);
		const review = async (where: { id: string }, rating: number) => {
			const order = await create.order({ customer, unit: where });
			await prisma.review.create({
				data: { companyId: company.id, customerId: customer.id, orderId: order.id, rating },
			});
		};
		await review(unit, 5);
		await review(unit, 2);
		await review(second, 1);
		expect(await useCase.execute(company.slug)).toMatchObject([
			{ ratingAverage: 3.5, ratingCount: 2 },
			{ ratingAverage: 1, ratingCount: 1 },
		]);
	});

	test("by neighborhood, shows the range of fees and times it really serves", async () => {
		const row = (name: string, data: object) => ({
			fee: 0,
			...data,
			neighborhood: { create: { city: `Cidade ${unit.id}`, name, state: "PE" } },
		});
		const shown = async () => (await useCase.execute(company.slug))[0]!.neighborhoodDelivery;
		await prisma.unit.update({
			data: {
				deliveryFee: 1500,
				deliveryFeeFallbackEnabled: false,
				neighborhoodDeliveryEnabled: true,
				neighborhoods: { create: [row("Ibura", { excluded: true, fee: 1 })] },
			},
			where: { id: unit.id },
		});
		expect(await shown()).toBeNull();
		await prisma.unit.update({
			data: { neighborhoods: { create: [row("Derby", { fee: 700 })] } },
			where: { id: unit.id },
		});
		expect(await shown()).toEqual({ maxEtaMinutes: null, maxFee: 700, minEtaMinutes: null, minFee: 700 });
		await prisma.unit.update({
			data: {
				neighborhoods: {
					create: [
						row("Boa Vista", { etaMaxMinutes: 30, etaMinMinutes: 20, fee: 600 }),
						// Only one bound filled in: it counts for both ends.
						row("Pina", { etaMinMinutes: 45, fee: 900 }),
						row("Aflitos", { etaMaxMinutes: 15, fee: 800 }),
					],
				},
			},
			where: { id: unit.id },
		});
		expect(await shown()).toEqual({ maxEtaMinutes: 45, maxFee: 900, minEtaMinutes: 15, minFee: 600 });
		// With the flat fee on, everywhere else is served too.
		await prisma.unit.update({
			data: { deliveryEtaMaxMinutes: 90, deliveryEtaMinMinutes: 50, deliveryFeeFallbackEnabled: true },
			where: { id: unit.id },
		});
		expect(await shown()).toEqual({ maxEtaMinutes: 90, maxFee: 1500, minEtaMinutes: 15, minFee: 600 });
	});
});

describe("menu shown to customers", () => {
	const useCase = new ListPublicMenu(prisma);
	const menu = () => useCase.execute(company.slug, unit.slug);
	const titles = async () =>
		(await menu()).map(section => [section.categoryName, section.items.map(item => item.title)]);
	const item = async () => (await menu())[0]!.items[0]!;
	type NewProduct = NonNullable<Parameters<typeof create.product>[1]>;
	const sell = (title: string, data: NewProduct = {}) =>
		create.product(company, { title, units: [unit], ...data });
	const category = (name: string, position: number, data = {}) =>
		prisma.category.create({ data: { companyId: company.id, name, position, ...data } });
	const inUnit = (product: { unitProducts: { id: string }[] }, data: object) =>
		prisma.unitProduct.update({ data, where: { id: product.unitProducts[0]!.id } });

	test("follows the order of the categories, with loose products last", async () => {
		const [second, first] = [await category("Bebidas", 2), await category("Pães", 1)];
		await sell("Avulso");
		await sell("Combo", { categories: { create: [{ categoryId: first.id }, { categoryId: second.id }] } });
		await sell("Chá", { categories: { create: { categoryId: second.id } } });
		await create.product(company, { title: "Sem unidade" });
		await inUnit(await sell("Pausado"), { available: false });
		expect(await titles()).toEqual([
			["Pães", ["Combo"]],
			["Bebidas", ["Chá", "Combo"]],
			[null, ["Avulso"]],
		]);
	});

	test("an unknown, inactive or incomplete unit, or one of another company, has no menu", async () => {
		await sell("Pão");
		expect(await useCase.execute(undefined, unit.slug)).toEqual([]);
		expect(await useCase.execute("missing", unit.slug)).toEqual([]);
		expect(await useCase.execute(other.slug, unit.slug)).toEqual([]);
		expect(await titles()).toHaveLength(1);
		await prisma.unit.update({ data: { cnpj: null }, where: { id: unit.id } });
		expect(await menu()).toEqual([]);
		await prisma.unit.update({ data: { active: false, cnpj: unit.cnpj }, where: { id: unit.id } });
		expect(await menu()).toEqual([]);
	});

	test("categories and tags chosen by the unit replace the ones of the product", async () => {
		const [own, chosen] = [await category("Do produto", 1), await category("Da unidade", 2)];
		const [tag, unitTag] = await Promise.all(
			["Novo", "Só aqui"].map(name => prisma.tag.create({ data: { companyId: company.id, name } })),
		);
		const product = await sell("Pão", {
			categories: { create: { categoryId: own.id } },
			tags: { create: { tagId: tag!.id } },
		});
		const seen = async () =>
			(await menu()).map(row => [row.categoryName, row.items[0]!.tags.map(each => each.name)]);
		expect(await seen()).toEqual([["Do produto", ["Novo"]]]);
		await inUnit(product, {
			categories: { create: { categoryId: chosen.id } },
			categoriesOverridden: true,
			tags: { create: { tagId: unitTag!.id } },
			tagsOverridden: true,
		});
		expect(await seen()).toEqual([["Da unidade", ["Só aqui"]]]);
	});

	test("outside its window a product, category or tag is not shown, on the unit's clock", async () => {
		// Wednesday, 12:00 in São Paulo and 11:00 in Manaus.
		setSystemTime(new Date("2026-06-10T15:00:00Z"));
		const lunch = { availableFrom: "11:30", availableUntil: "14:00" };
		const night = { availableFrom: "18:00", availableUntil: "23:00" };
		const [now, later] = [await category("Almoço", 1, lunch), await category("Jantar", 2, night)];
		const tag = await prisma.tag.create({ data: { companyId: company.id, name: "Noite", ...night } });
		await sell("Prato", {
			categories: { create: [{ categoryId: now.id }, { categoryId: later.id }] },
			tags: { create: { tagId: tag.id } },
		});
		// Its only category is closed: it disappears instead of becoming a loose product.
		await sell("Sopa", { categories: { create: { categoryId: later.id } } });
		await sell("Só à noite", night);
		await inUnit(await sell("Liberado aqui", night), { windowOverridden: true });
		expect(await titles()).toEqual([
			["Almoço", ["Prato"]],
			[null, ["Liberado aqui"]],
		]);
		expect((await item()).tags).toEqual([]);
		await prisma.unit.update({ data: { timeZone: "America/Manaus" }, where: { id: unit.id } });
		expect(await titles()).toEqual([[null, ["Liberado aqui"]]]);
	});

	test("without ingredients or finished stock the product disappears", async () => {
		const flour = await prisma.inventoryItem.create({
			data: { companyId: company.id, name: "Farinha", unit: "gram" },
		});
		const recipe = { create: { inventoryItemId: flour.id, quantity: 100 } };
		// A recipe makes the finished stock irrelevant.
		await inUnit(await sell("Pão", { recipeIngredients: recipe }), { stock: 0 });
		await inUnit(await sell("Último"), { stock: 1 });
		await inUnit(await sell("Esgotado"), { stock: 0 });
		expect(await titles()).toEqual([[null, ["Último"]]]);
		await prisma.unitInventoryBalance.create({
			data: { inventoryItemId: flour.id, quantity: 150, reservedQuantity: 50, unitId: unit.id },
		});
		expect(await titles()).toEqual([[null, ["Pão", "Último"]]]);
		await prisma.unitInventoryBalance.updateMany({
			data: { reservedQuantity: 51 },
			where: { inventoryItemId: flour.id },
		});
		expect(await titles()).toEqual([[null, ["Último"]]]);
	});

	const withOptions = (
		options: {
			available?: boolean;
			description?: string;
			name: string;
			priceDeltaCents?: number;
			sortOrder?: number;
		}[],
		group: { maxSelect?: number | null; required?: boolean } = {},
	) =>
		sell("Açaí", {
			optionGroups: {
				create: { maxSelect: 1, name: "Tamanho", options: { create: options }, priceRule: "sum", ...group },
			},
		});

	test("options reflect what the unit renamed, hid, paused and added", async () => {
		const product = await withOptions([
			{ description: "300 ml", name: "P", priceDeltaCents: 100, sortOrder: 1 },
			{ name: "M", sortOrder: 2 },
			{ name: "G", sortOrder: 3 },
			{ available: false, name: "Fora de linha", sortOrder: 4 },
		]);
		const group = await prisma.optionGroup.findFirstOrThrow({
			include: { options: { orderBy: { sortOrder: "asc" } } },
			where: { productId: product.id },
		});
		const [p, m, g] = group.options;
		const second = await prisma.optionGroup.create({
			data: { maxSelect: 1, name: "Extras", priceRule: "sum", productId: product.id, sortOrder: 9 },
		});
		await inUnit(product, {
			additionalOptions: {
				create: [
					{ groupId: group.id, name: "Da casa", priceDeltaCents: 50, sortOrder: 0 },
					{ available: false, groupId: group.id, name: "Pausada" },
					{ groupId: second.id, name: "Granola" },
				],
			},
			excludedOptions: { create: { optionId: g!.id } },
			optionOverrides: {
				create: [
					{ name: "Pequeno", optionId: p!.id, priceDeltaCents: 200, sortOrder: 5 },
					{ available: false, optionId: m!.id },
				],
			},
		});
		const shown = (await item()).optionGroups;
		expect(shown.map(each => [each.name, each.options.map(option => option.name)])).toEqual([
			["Tamanho", ["Da casa", "Pequeno"]],
			["Extras", ["Granola"]],
		]);
		expect(shown[0]!.options[1]).toMatchObject({ description: "300 ml", id: p!.id, priceDeltaCents: 200 });
	});

	test("the starting price adds the cheapest option of each required group", async () => {
		await withOptions(
			[
				{ name: "P", priceDeltaCents: 500 },
				{ name: "G", priceDeltaCents: 900 },
			],
			{
				required: true,
			},
		);
		expect(await item()).toMatchObject({ fromPriceCents: 1500, priceCents: 1000 });
		await prisma.optionGroup.updateMany({ data: { required: false } });
		expect((await item()).fromPriceCents).toBe(1000);
	});

	test("a required group with nothing to choose hides the product", async () => {
		await withOptions([{ available: false, name: "P" }], { maxSelect: null, required: true });
		expect(await menu()).toEqual([]);
		await prisma.option.updateMany({ data: { available: true } });
		expect(await titles()).toEqual([[null, ["Açaí"]]]);
	});

	test("price: the unit's, then its promotion, then the discount", async () => {
		const product = await sell("Pão");
		const price = async () => {
			const { priceCents, regularPriceCents } = await item();
			return [priceCents, regularPriceCents];
		};
		expect(await price()).toEqual([1000, 1000]);
		await inUnit(product, { priceCentsOverride: 1200 });
		expect(await price()).toEqual([1200, 1200]);
		await inUnit(product, { promotionalPriceCents: 800 });
		expect(await price()).toEqual([800, 1200]);
		const discount = { name: "Metade", productIds: [product.id], type: "percent", value: 50 };
		await prisma.discount.create({ data: { ...discount, companyId: other.id, kind: "real" } });
		expect(await price()).toEqual([800, 1200]);
		await prisma.discount.create({ data: { ...discount, companyId: company.id, kind: "real" } });
		expect(await price()).toEqual([400, 1200]);
	});

	test("cashback appears only with points on, the unit's own percentage first", async () => {
		const product = await sell("Pão", { cashbackPercentOverride: 3 });
		expect((await item()).cashbackPercent).toBeNull();
		await prisma.company.update({ data: { loyaltyEnabled: true }, where: { id: company.id } });
		expect((await item()).cashbackPercent).toBeNull();
		await prisma.unit.update({ data: { loyaltyEnabled: true }, where: { id: unit.id } });
		expect((await item()).cashbackPercent).toBe(3);
		await inUnit(product, { cashbackPercentOverride: 7 });
		expect((await item()).cashbackPercent).toBe(7);
	});

	test("shows the average review and only the fees charged per product", async () => {
		const product = await sell("Pão");
		expect(await item()).toMatchObject({ productFees: [], ratingAverage: null, ratingCount: 0 });
		const customer = await create.customer(company);
		for (const rating of [5, 2]) {
			const order = await create.order({ customer, unit });
			await prisma.productReview.create({
				data: {
					companyId: company.id,
					customerId: customer.id,
					orderId: order.id,
					productId: product.id,
					rating,
				},
			});
		}
		const fees = await Promise.all(
			[
				["product", "product_explicit"],
				["order", "checkout_only"],
			].map(([applicationScope, displayMode]) =>
				prisma.platformFee.create({
					data: {
						applicationScope: applicationScope!,
						displayMode: displayMode!,
						fixedValue: 30,
						name: applicationScope!,
						nameKey: `${unit.id}${applicationScope}`,
					},
				}),
			),
		);
		const shown = await item();
		await prisma.platformFee.deleteMany({ where: { id: { in: fees.map(fee => fee.id) } } });
		expect(shown).toMatchObject({ ratingAverage: 3.5, ratingCount: 2 });
		expect(shown.productFees.map(fee => fee.id)).toEqual([fees[0]!.id]);
	});
});

describe("WhatsApp of a unit", () => {
	/** WAHA in memory, behind the real client. `broken` makes every request fail that way. */
	let sessions: Map<string, WahaSessionInfo>;
	let requests: string[];
	let broken: (() => Response) | undefined;
	let service: UnitWhatsApp;
	beforeEach(() => {
		sessions = new Map();
		requests = [];
		broken = undefined;
		const waha = async (input: string | URL | Request, init?: RequestInit) => {
			const { pathname } = new URL(String(input));
			const method = init?.method ?? "GET";
			requests.push(`${method} ${pathname}`);
			if (broken) return broken();
			if (pathname.endsWith("/auth/qr"))
				return new Response("qr", { headers: { "content-type": "image/png" } });
			if (pathname === "/api/sessions") {
				const { config, name } = JSON.parse(String(init!.body));
				sessions.set(name, { config, name, status: "SCAN_QR_CODE" });
				return Response.json(sessions.get(name));
			}
			const [name, action] = pathname.replace("/api/sessions/", "").split("/") as [string, string?];
			const session = sessions.get(name);
			if (!session) return new Response(null, { status: 404 });
			if (method === "PUT") session.config = JSON.parse(String(init!.body)).config;
			if (action) session.status = action === "logout" ? "STOPPED" : "STARTING";
			if (action === "logout") session.me = undefined;
			return Response.json(session);
		};
		service = new UnitWhatsApp(
			prisma,
			() =>
				new WahaClient(
					{ baseUrl: "https://waha.test", session: "default" },
					Object.assign(waha, { preconnect: fetch.preconnect }),
				),
		);
	});
	const connection = () => prisma.unitWhatsAppConnection.findUnique({ where: { unitId: unit.id } });
	const name = () => `sim-delivery_${company.slug}_${unit.slug}`;
	const setSession = (data: Partial<WahaSessionInfo>) =>
		sessions.set(name(), { ...sessions.get(name())!, name: name(), ...data });

	test("connects, reads the QR code, recognizes the phone and disconnects", async () => {
		expect(await service.get(company.id, unit.id)).toEqual({
			configured: false,
			connectedPhone: null,
			lastConnectedAt: null,
			lastError: null,
			lastSyncedAt: null,
			sessionName: null,
			status: null,
		});
		expect(await service.connect(company.id, unit.id)).toMatchObject({
			configured: true,
			connectedPhone: null,
			lastConnectedAt: null,
			sessionName: name(),
			status: "SCAN_QR_CODE",
		});
		expect(sessions.get(name())!.config!.metadata).toEqual({
			"sim-delivery.companyId": company.id,
			"sim-delivery.unitId": unit.id,
		});
		expect(await service.qr(company.id, unit.id)).toBe(
			`data:image/png;base64,${Buffer.from("qr").toString("base64")}`,
		);
		setSession({ me: { id: "5581999999999@c.us" }, status: "WORKING" });
		expect(await service.get(company.id, unit.id)).toMatchObject({
			connectedPhone: "+5581999999999",
			lastConnectedAt: expect.any(String),
			status: "WORKING",
		});
		expect(await service.disconnect(company.id, unit.id)).toMatchObject({
			connectedPhone: null,
			status: "STOPPED",
		});
		expect(await connection()).toMatchObject({ connectedPhone: null, lastStatus: "STOPPED" });
		// Connecting again starts the stopped session instead of creating another.
		expect(await service.connect(company.id, unit.id)).toMatchObject({ status: "STARTING" });
		expect(requests.filter(request => request === "POST /api/sessions")).toHaveLength(1);
		expect(requests).toContain(`POST /api/sessions/${name()}/start`);
	});

	test("another company reaches no operation; the platform does", async () => {
		await service.connect(company.id, unit.id);
		requests.length = 0;
		for (const operation of ["get", "connect", "qr", "disconnect"] as const)
			await expect(service[operation](other.id, unit.id)).rejects.toMatchObject(notFound);
		expect(requests).toEqual([]);
		expect(await service.get(null, unit.id)).toMatchObject({ configured: true });
	});

	test("without a connection there is no QR code nor anything to disconnect", async () => {
		await expect(service.qr(company.id, unit.id)).rejects.toMatchObject({
			message: "WHATSAPP_NOT_CONFIGURED",
		});
		await expect(service.disconnect(company.id, unit.id)).rejects.toMatchObject({
			message: "WHATSAPP_NOT_CONFIGURED",
		});
	});

	test("when WAHA is down the panel shows the last state and the reason", async () => {
		await service.connect(company.id, unit.id);
		const unavailable = { message: "WHATSAPP_UNAVAILABLE" };
		broken = () => new Response(null, { status: 503 });
		expect(await service.get(company.id, unit.id)).toMatchObject({
			lastError: "Não foi possível iniciar a sessão WAHA.",
			status: "SCAN_QR_CODE",
		});
		await expect(service.qr(company.id, unit.id)).rejects.toMatchObject(unavailable);
		await expect(service.disconnect(company.id, unit.id)).rejects.toMatchObject(unavailable);
		await expect(service.connect(company.id, unit.id)).rejects.toMatchObject({
			...unavailable,
			description: undefined,
		});

		broken = () => {
			throw new DOMException("late", "TimeoutError");
		};
		await expect(service.connect(company.id, unit.id)).rejects.toMatchObject(unavailable);
		expect((await connection())!.lastError).toBe("WAHA excedeu o tempo limite para iniciar a sessão.");
		broken = () => {
			throw new Error("socket");
		};
		expect((await service.get(company.id, unit.id)).lastError).toBe(
			"Não foi possível iniciar a sessão WAHA.",
		);
		// The error goes away once it answers again.
		broken = undefined;
		expect((await service.get(company.id, unit.id)).lastError).toBeNull();
	});

	test("a first connection that never worked is reported as failed", async () => {
		broken = () => new Response(null, { status: 503 });
		await expect(service.connect(company.id, unit.id)).rejects.toMatchObject({
			message: "WHATSAPP_UNAVAILABLE",
		});
		expect(await service.get(company.id, unit.id)).toMatchObject({ configured: true, status: "FAILED" });
	});

	test("by default it talks to the WAHA server set in the environment", async () => {
		const received: (string | null)[] = [];
		const server = Bun.serve({
			fetch: request => {
				received.push(request.headers.get("x-api-key"));
				return Response.json({
					config: { metadata: { "sim-delivery.companyId": company.id, "sim-delivery.unitId": unit.id } },
					name: name(),
					status: "WORKING",
				});
			},
			hostname: "127.0.0.1",
			port: 0,
		});
		const { WAHA_API_KEY, WAHA_BASE_URL } = process.env;
		Object.assign(process.env, { WAHA_API_KEY: "chave", WAHA_BASE_URL: server.url.origin });
		try {
			expect(await new UnitWhatsApp(prisma).connect(company.id, unit.id)).toMatchObject({
				status: "WORKING",
			});
			expect(received).toEqual(["chave"]);
		} finally {
			for (const [key, value] of Object.entries({ WAHA_API_KEY, WAHA_BASE_URL }))
				if (value === undefined) delete process.env[key];
				else process.env[key] = value;
			await server.stop(true);
		}
	});

	test("the session of another unit is never taken over", async () => {
		const second = await create.unit(company);
		setSession({
			config: { metadata: { "sim-delivery.companyId": company.id, "sim-delivery.unitId": second.id } },
			status: "WORKING",
		});
		await expect(service.connect(company.id, unit.id)).rejects.toMatchObject({
			message: "WHATSAPP_SESSION_CONFLICT",
		});
		expect((await connection())!.lastError).toBe("Não foi possível conectar a sessão de WhatsApp.");
		// Also when it failed and was once ours: the other unit still exists.
		setSession({ status: "FAILED" });
		expect(await service.get(company.id, unit.id)).toMatchObject({
			lastError: "Não foi possível conectar a sessão de WhatsApp.",
		});
		expect(requests.every(request => request.startsWith("GET"))).toBe(true);
	});

	test("a failed session left by a deleted unit is recovered", async () => {
		await service.connect(company.id, unit.id);
		setSession({
			config: { metadata: { "sim-delivery.companyId": "deleted", "sim-delivery.unitId": "deleted" } },
			status: "FAILED",
		});
		expect(await service.get(company.id, unit.id)).toMatchObject({ lastError: null, status: "STARTING" });
		expect(sessions.get(name())!.config!.metadata).toEqual({
			"sim-delivery.companyId": company.id,
			"sim-delivery.unitId": unit.id,
		});
	});

	test("a session created at the same time by someone else is reused, other refusals are reported", async () => {
		const metadata = { "sim-delivery.companyId": company.id, "sim-delivery.unitId": unit.id };
		const replies = [404, 409, 200];
		broken = () => {
			const status = replies.shift()!;
			return status === 200
				? Response.json({ config: { metadata }, name: name(), status: "SCAN_QR_CODE" })
				: new Response(null, { status });
		};
		expect(await service.connect(company.id, unit.id)).toMatchObject({ status: "SCAN_QR_CODE" });
		replies.push(404, 500);
		await expect(service.connect(company.id, unit.id)).rejects.toMatchObject({
			description: undefined,
			message: "WHATSAPP_UNAVAILABLE",
		});
	});
});

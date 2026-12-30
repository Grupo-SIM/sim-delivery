import { describe, expect, test } from "bun:test";
import {
	CreatePromotionalImage,
	DeletePromotionalImage,
	ListPromotionalImages,
	ListPromotionalImageUnits,
	ListUnitPromotionalImages,
	SetPromotionalImageUnits,
	SetUnitPromotionalImages,
	UpdatePromotionalImage,
} from "../../src/modules/promotionalImages/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

const image = (company: { id: string }, title = "Combo") =>
	prisma.promotionalImage.create({
		data: { companyId: company.id, imageUrl: "https://cdn.test/promo.png", title },
	});
const find = (id: string) => prisma.promotionalImage.findUnique({ where: { id } });
const links = (unitId: string) =>
	prisma.unitPromotionalImage.findMany({ orderBy: { position: "asc" }, where: { unitId } });

describe("promotional images", () => {
	test("each company creates and lists only its own, oldest first", async () => {
		const [company, other] = [await create.company(), await create.company()];
		await image(other, "Alheia");
		const useCase = new CreatePromotionalImage(prisma);
		for (const title of ["Primeira", "Segunda"])
			await useCase.execute(company.id, { imageUrl: "https://cdn.test/a.png", title });
		const listed = await new ListPromotionalImages(prisma).execute(company.id);
		expect(listed.map(row => row.title)).toEqual(["Primeira", "Segunda"]);
	});

	test("an account without a company cannot use them", async () => {
		const existing = await image(await create.company());
		const unit = await create.unit({ id: existing.companyId });
		const body = { imageUrl: "https://cdn.test/a.png", title: "X" };
		await expect(new ListPromotionalImages(prisma).execute(null)).rejects.toMatchObject({
			message: "NO_COMPANY",
		});
		await expect(new CreatePromotionalImage(prisma).execute(null, body)).rejects.toMatchObject({
			message: "NO_COMPANY",
		});
		await expect(new SetPromotionalImageUnits(prisma).execute(null, existing.id, [])).rejects.toMatchObject({
			message: "NO_COMPANY",
		});
		await expect(new SetUnitPromotionalImages(prisma).execute(null, unit.id, [])).rejects.toMatchObject({
			message: "NO_COMPANY",
		});
		await expect(new UpdatePromotionalImage(prisma).execute(null, existing.id, body)).rejects.toMatchObject({
			message: "PROMOTIONAL_IMAGE_NOT_FOUND",
		});
		await expect(new DeletePromotionalImage(prisma).execute(null, existing.id)).rejects.toMatchObject({
			message: "PROMOTIONAL_IMAGE_NOT_FOUND",
		});
		await expect(new ListPromotionalImageUnits(prisma).execute(null, existing.id)).rejects.toMatchObject({
			message: "PROMOTIONAL_IMAGE_NOT_FOUND",
		});
		await expect(new ListUnitPromotionalImages(prisma).execute(null, unit.id)).rejects.toMatchObject({
			message: "UNIT_NOT_FOUND",
		});
		expect(await find(existing.id)).toEqual(existing);
	});

	test("another company can neither edit, delete, place nor inspect an image", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const existing = await image(company);
		const missing = "PROMOTIONAL_IMAGE_NOT_FOUND";
		await expect(
			new UpdatePromotionalImage(prisma).execute(other.id, existing.id, { title: "Invadida" }),
		).rejects.toMatchObject({ message: missing });
		await expect(new DeletePromotionalImage(prisma).execute(other.id, existing.id)).rejects.toMatchObject({
			message: missing,
		});
		await expect(new ListPromotionalImageUnits(prisma).execute(other.id, existing.id)).rejects.toMatchObject({
			message: missing,
		});
		await expect(
			new SetPromotionalImageUnits(prisma).execute(other.id, existing.id, []),
		).rejects.toMatchObject({ message: missing });
		expect(await find(existing.id)).toEqual(existing);
	});

	test("the own company edits and deletes", async () => {
		const company = await create.company();
		const existing = await image(company);
		await new UpdatePromotionalImage(prisma).execute(company.id, existing.id, { title: "Nova" });
		expect(await find(existing.id)).toMatchObject({ imageUrl: existing.imageUrl, title: "Nova" });
		await new DeletePromotionalImage(prisma).execute(company.id, existing.id);
		expect(await find(existing.id)).toBeNull();
	});

	test("choosing the units of an image replaces the previous choice, without repetition", async () => {
		const company = await create.company();
		const [north, south] = [await create.unit(company), await create.unit(company)];
		const existing = await image(company);
		const set = new SetPromotionalImageUnits(prisma);
		const list = new ListPromotionalImageUnits(prisma);

		expect(await set.execute(company.id, existing.id, [north.id, north.id])).toEqual([north.id]);
		expect(await list.execute(company.id, existing.id)).toEqual([north.id]);
		await set.execute(company.id, existing.id, [south.id]);
		expect(await list.execute(company.id, existing.id)).toEqual([south.id]);
		expect(await set.execute(company.id, existing.id, [])).toEqual([]);
		expect(await list.execute(company.id, existing.id)).toEqual([]);
	});

	test("someone restricted to units sees and replaces only those", async () => {
		const company = await create.company();
		const [north, south] = [await create.unit(company), await create.unit(company)];
		const existing = await image(company);
		const set = new SetPromotionalImageUnits(prisma);
		const list = new ListPromotionalImageUnits(prisma);
		await set.execute(company.id, existing.id, [north.id, south.id]);
		await set.execute(company.id, existing.id, [], [north.id]);
		expect(await list.execute(company.id, existing.id)).toEqual([south.id]);
		expect(await list.execute(company.id, existing.id, [north.id])).toEqual([]);
	});

	test("an image is not placed in another company's unit, and the current choice stays", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const [unit, foreign] = [await create.unit(company), await create.unit(other)];
		const existing = await image(company);
		const set = new SetPromotionalImageUnits(prisma);
		await set.execute(company.id, existing.id, [unit.id]);
		await expect(set.execute(company.id, existing.id, [unit.id, foreign.id])).rejects.toMatchObject({
			message: "UNIT_NOT_FOUND",
		});
		expect(await links(unit.id)).toHaveLength(1);
		expect(await links(foreign.id)).toEqual([]);
	});

	test("the unit shows its images in the chosen order", async () => {
		const company = await create.company();
		const unit = await create.unit(company);
		const [a, b] = [await image(company, "A"), await image(company, "B")];
		const set = new SetUnitPromotionalImages(prisma);
		const listed = await set.execute(company.id, unit.id, [b.id, a.id, b.id]);
		expect(listed.map(row => row.title)).toEqual(["B", "A"]);
		expect(await new ListUnitPromotionalImages(prisma).execute(company.id, unit.id)).toEqual(listed);
		expect(await set.execute(company.id, unit.id, [])).toEqual([]);
		expect(await links(unit.id)).toEqual([]);
	});

	test("replacing the units of an image keeps its position in each carousel", async () => {
		const company = await create.company();
		const [north, south] = [await create.unit(company), await create.unit(company)];
		const [a, b] = [await image(company, "A"), await image(company, "B")];
		const setUnit = new SetUnitPromotionalImages(prisma);
		const setImage = new SetPromotionalImageUnits(prisma);
		await setUnit.execute(company.id, north.id, [b.id, a.id]);
		await setImage.execute(company.id, b.id, [north.id, south.id]);
		expect((await links(north.id)).map(row => [row.promotionalImageId, row.position])).toEqual([
			[b.id, 0],
			[a.id, 1],
		]);
		expect((await links(south.id)).map(row => [row.promotionalImageId, row.position])).toEqual([[b.id, 0]]);
		await setUnit.execute(company.id, south.id, [a.id]);
		await setImage.execute(company.id, b.id, [north.id, south.id]);
		expect((await links(south.id)).map(row => [row.promotionalImageId, row.position])).toEqual([
			[a.id, 0],
			[b.id, 1],
		]);
		expect((await links(north.id)).map(row => [row.promotionalImageId, row.position])).toEqual([
			[b.id, 0],
			[a.id, 1],
		]);
	});

	test("a unit accepts neither another company's image nor another company's request", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const unit = await create.unit(company);
		const [own, foreign] = [await image(company), await image(other)];
		const set = new SetUnitPromotionalImages(prisma);
		await set.execute(company.id, unit.id, [own.id]);
		await expect(set.execute(company.id, unit.id, [own.id, foreign.id])).rejects.toMatchObject({
			message: "PROMOTIONAL_IMAGE_NOT_FOUND",
		});
		await expect(set.execute(other.id, unit.id, [foreign.id])).rejects.toMatchObject({
			message: "UNIT_NOT_FOUND",
		});
		await expect(new ListUnitPromotionalImages(prisma).execute(other.id, unit.id)).rejects.toMatchObject({
			message: "UNIT_NOT_FOUND",
		});
		expect((await links(unit.id)).map(row => row.promotionalImageId)).toEqual([own.id]);
	});
});

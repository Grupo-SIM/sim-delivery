import { describe, expect, it } from "bun:test";
import type { PrismaInstance } from "@/shared/infra/sql";
import { CreateUnit } from "./CreateUnit";
import { DeleteUnit } from "./DeleteUnit";
import { ListUnits } from "./ListUnits";
import { UpdateUnit } from "./UpdateUnit";

function prismaWith(
	units: Array<{ id: string; companyId: string }>,
	orderUnitIds: string[] = [],
	failures: { create?: unknown; update?: unknown } = {},
) {
	const deleted: string[] = [];
	const updated: unknown[] = [];
	const created: unknown[] = [];
	return {
		created,
		deleted,
		prisma: {
			company: { findUnique: async () => ({ cnpjSource: "COMPANY" }) },
			order: {
				count: async ({ where }: { where: { unitId: string } }) =>
					orderUnitIds.filter(id => id === where.unitId).length,
			},
			unit: {
				create: async ({ data }: { data: unknown }) => {
					if (failures.create) throw failures.create;
					created.push(data);
					return { id: "new", ...(data as object) };
				},
				delete: async ({ where }: { where: { id: string } }) => {
					deleted.push(where.id);
				},
				findFirst: async ({ where }: { where: { companyId?: string; id: string } }) =>
					units.find(u => (where.companyId ? u.companyId === where.companyId : true) && u.id === where.id) ??
					null,
				findMany: async ({ where }: { where: { companyId?: string } }) =>
					where.companyId ? units.filter(u => u.companyId === where.companyId) : units,
				update: async ({ data, where }: { data: object; where: { id: string } }) => {
					if (failures.update) throw failures.update;
					updated.push({ data, where });
					return { id: where.id, ...data };
				},
			},
		} as unknown as PrismaInstance,
		updated,
	};
}

describe("units use-cases", () => {
	it("CreateUnit requires a company", async () => {
		const { prisma } = prismaWith([]);
		await expect(new CreateUnit(prisma).execute(null, { name: "X" })).rejects.toThrow("NO_COMPANY");
	});

	it("CreateUnit attaches the companyId", async () => {
		const { created, prisma } = prismaWith([]);
		await new CreateUnit(prisma).execute("cmp_1", { name: "Center" });
		expect(created[0]).toMatchObject({ companyId: "cmp_1", name: "Center", slug: "center" });
	});

	it("CreateUnit refuses an invalid time zone and maps a repeated name", async () => {
		await expect(
			new CreateUnit(prismaWith([]).prisma).execute("cmp_1", { name: "X", timeZone: "Mars/Olympus" }),
		).rejects.toThrow("INVALID_TIME_ZONE");
		await expect(
			new CreateUnit(prismaWith([], [], { create: { code: "P2002" } }).prisma).execute("cmp_1", {
				name: "X",
			}),
		).rejects.toThrow("UNIT_NAME_TAKEN");
		await expect(
			new CreateUnit(prismaWith([], [], { create: new Error("database down") }).prisma).execute("cmp_1", {
				name: "X",
			}),
		).rejects.toThrow("database down");
	});

	it("ListUnits lists across companies without a company and scopes otherwise", async () => {
		const { prisma } = prismaWith([{ companyId: "cmp_1", id: "u1" }]);
		expect(await new ListUnits(prisma).execute(null)).toHaveLength(1);
		expect(await new ListUnits(prisma).execute("cmp_1")).toHaveLength(1);
	});

	it("ListUnits exposes every assigned unit to a multi-unit staff member", async () => {
		const units = [
			{ companyId: "cmp_1", hours: [], id: "u1", isOpenManual: null, staffUserIds: ["staff_1"] },
			{ companyId: "cmp_1", hours: [], id: "u2", isOpenManual: null, staffUserIds: ["staff_1"] },
			{ companyId: "cmp_1", hours: [], id: "u3", isOpenManual: null, staffUserIds: ["staff_2"] },
		];
		const prisma = {
			company: { findUnique: async () => ({ cnpjSource: "COMPANY" }) },
			unit: {
				findMany: async ({
					where,
				}: {
					where: { companyId: string; staffUnits?: { some: { userId: string } } };
				}) =>
					units.filter(
						unit =>
							unit.companyId === where.companyId &&
							(!where.staffUnits || unit.staffUserIds.includes(where.staffUnits.some.userId)),
					),
			},
		} as unknown as PrismaInstance;

		const result = await new ListUnits(prisma).execute("cmp_1", "manager", "staff_1");
		expect(result.map(unit => unit.id)).toEqual(["u1", "u2"]);
	});

	it("ListUnits flags units without own CNPJ as incomplete only when a unit document is required", async () => {
		const units = [
			{ cnpj: null, companyId: "cmp_1", hours: [], id: "u1", isOpenManual: null },
			{ cnpj: "11222333000181", companyId: "cmp_1", hours: [], id: "u2", isOpenManual: null },
		];
		const prismaFor = (cnpjSource: string) =>
			({
				company: { findUnique: async () => ({ cnpjSource }) },
				unit: { findMany: async () => units },
			}) as unknown as PrismaInstance;

		const strict = await new ListUnits(prismaFor("UNIT")).execute("cmp_1");
		expect(strict.map(unit => unit.incomplete)).toEqual([true, false]);
		const relaxed = await new ListUnits(prismaFor("COMPANY")).execute("cmp_1");
		expect(relaxed.map(unit => unit.incomplete)).toEqual([false, false]);
	});

	it("UpdateUnit rejects a unit from another company", async () => {
		const { prisma } = prismaWith([{ companyId: "cmp_1", id: "u1" }]);
		await expect(new UpdateUnit(prisma).execute("cmp_2", "u1", { name: "Y" })).rejects.toThrow(
			"UNIT_NOT_FOUND",
		);
	});

	it("UpdateUnit refuses an invalid time zone and maps a repeated name", async () => {
		await expect(
			new UpdateUnit(prismaWith([{ companyId: "cmp_1", id: "u1" }]).prisma).execute("cmp_1", "u1", {
				timeZone: "Mars/Olympus",
			}),
		).rejects.toThrow("INVALID_TIME_ZONE");
		await expect(
			new UpdateUnit(
				prismaWith([{ companyId: "cmp_1", id: "u1" }], [], { update: { code: "P2002" } }).prisma,
			).execute("cmp_1", "u1", { name: "Outra" }),
		).rejects.toThrow("UNIT_NAME_TAKEN");
		await expect(
			new UpdateUnit(
				prismaWith([{ companyId: "cmp_1", id: "u1" }], [], { update: new Error("database down") }).prisma,
			).execute("cmp_1", "u1", { name: "Outra" }),
		).rejects.toThrow("database down");
	});

	it("UpdateUnit allows superAdmin (null company) to update a unit from any company", async () => {
		const { prisma } = prismaWith([{ companyId: "cmp_1", id: "u1" }]);
		const unit = await new UpdateUnit(prisma).execute(null, "u1", { name: "Y" });
		expect(unit).toMatchObject({ id: "u1", name: "Y" });
	});

	it("UpdateUnit preserves the configured banner order", async () => {
		const { prisma, updated } = prismaWith([{ companyId: "cmp_1", id: "u1" }]);
		const bannerUrls = ["https://example.com/first.png", "https://example.com/second.png"];

		await new UpdateUnit(prisma).execute("cmp_1", "u1", { bannerUrls });

		expect(updated).toContainEqual({ data: { bannerUrls }, where: { id: "u1" } });
	});

	it("DeleteUnit removes a unit without orders", async () => {
		const { deleted, prisma } = prismaWith([{ companyId: "cmp_1", id: "u1" }]);
		await new DeleteUnit(prisma).execute("cmp_1", "u1");
		expect(deleted).toEqual(["u1"]);
	});

	it("DeleteUnit deactivates a unit with orders", async () => {
		const { prisma, updated } = prismaWith([{ companyId: "cmp_1", id: "u1" }], ["u1"]);
		await new DeleteUnit(prisma).execute("cmp_1", "u1");
		expect(updated).toContainEqual({ data: { active: false }, where: { id: "u1" } });
	});

	it("DeleteUnit allows superAdmin (null company) to delete a unit from any company", async () => {
		const { deleted, prisma } = prismaWith([{ companyId: "cmp_1", id: "u1" }]);
		await new DeleteUnit(prisma).execute(null, "u1");
		expect(deleted).toEqual(["u1"]);
	});
});

it("ListUnits orders paused units first", async () => {
	const units = [
		{ active: true, companyId: "cmp_1", hours: [], id: "u1", isOpenManual: null },
		{ active: false, companyId: "cmp_1", hours: [], id: "u2", isOpenManual: null },
		{ active: false, companyId: "cmp_1", hours: [], id: "u3", isOpenManual: null },
	];
	let capturedOrderBy: unknown;
	const prisma = {
		company: { findUnique: async () => ({ cnpjSource: "COMPANY" }) },
		unit: {
			findMany: async ({ orderBy }: { orderBy?: unknown }) => {
				capturedOrderBy = orderBy;
				return units;
			},
		},
	} as unknown as PrismaInstance;

	const result = await new ListUnits(prisma).execute("cmp_1");

	expect(capturedOrderBy).toEqual([{ active: "asc" }, { createdAt: "asc" }]);
	expect(result.map(unit => unit.id)).toEqual(["u1", "u2", "u3"]);
});

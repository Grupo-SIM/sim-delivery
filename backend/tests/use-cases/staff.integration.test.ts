import { describe, expect, test } from "bun:test";
import {
	InviteStaff,
	ListCouriers,
	ListStaff,
	RemoveStaff,
	UpdateStaffRole,
	UpdateStaffUnits,
} from "../../src/modules/staff/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

/** Stand-in for Better Auth: creates the account the way it does and records the password emails. */
function inviter() {
	const resets: string[] = [];
	const invite = new InviteStaff(
		prisma,
		async ({ body }) => ({
			user: await prisma.user.create({
				data: { email: body.email, id: crypto.randomUUID(), name: body.name },
			}),
		}),
		async ({ body }) => resets.push(body.email),
	);
	return { invite, resets };
}
const email = () => `${crypto.randomUUID()}@example.test`;
const ids = (rows: { id: string }[]) => rows.map(({ id }) => id).sort();
const unitsOf = async (userId: string) =>
	(await prisma.staffUnit.findMany({ where: { userId } })).map(({ unitId }) => unitId).sort();
const roleOf = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).role;

/** Two units of one company plus a second company, each with its own staff. */
async function scenario() {
	const [company, other] = [await create.company(), await create.company()];
	const [first, second] = [await create.unit(company), await create.unit(company)];
	return { company, first, foreignUnit: await create.unit(other), other, second };
}

describe("inviting staff", () => {
	test("links the new account to the company, role and units", async () => {
		const { company, first, second } = await scenario();
		const { invite, resets } = inviter();
		const address = email();
		const staff = await invite.execute({
			companyId: company.id,
			email: address,
			name: "Ana",
			role: "attendant",
			unitIds: [first.id, second.id],
		});
		expect(await prisma.user.findUniqueOrThrow({ where: { id: staff.id } })).toMatchObject({
			companyId: company.id,
			role: "attendant",
		});
		expect(await unitsOf(staff.id)).toEqual(ids([first, second]));
		expect(resets).toEqual([address]);
	});

	test("the same unit given twice is linked once", async () => {
		const { company, first } = await scenario();
		const staff = await inviter().invite.execute({
			companyId: company.id,
			email: email(),
			name: "Ana",
			role: "kitchen",
			unitIds: [first.id, first.id],
		});
		expect(staff.unitIds).toEqual([first.id]);
		expect(await unitsOf(staff.id)).toEqual([first.id]);
	});

	test("an owner reaches the whole company, without unit links", async () => {
		const { company, first } = await scenario();
		const staff = await inviter().invite.execute({
			companyId: company.id,
			email: email(),
			name: "Dona",
			role: "owner",
			unitIds: [first.id],
		});
		expect(staff.unitIds).toEqual([]);
		expect(await unitsOf(staff.id)).toEqual([]);
	});

	test("refuses a unit of another company and creates no account", async () => {
		const { company, first, foreignUnit } = await scenario();
		const address = email();
		await expect(
			inviter().invite.execute({
				companyId: company.id,
				email: address,
				name: "Ana",
				role: "manager",
				unitIds: [first.id, foreignUnit.id],
			}),
		).rejects.toThrow("UNIT_NOT_FOUND");
		expect(await prisma.user.count({ where: { email: address } })).toBe(0);
	});

	test("the email is kept in lower case, and one in use is refused whatever its case", async () => {
		const { company, first } = await scenario();
		const address = email();
		const invite = (sent: string) =>
			inviter().invite.execute({
				companyId: company.id,
				email: sent,
				name: "Ana",
				role: "manager",
				unitIds: [first.id],
			});
		expect((await invite(address.toUpperCase())).email).toBe(address);
		await expect(invite(address.toUpperCase())).rejects.toThrow("EMAIL_TAKEN");
	});

	test("does not take over the account of someone from another company", async () => {
		const { company, first, other } = await scenario();
		const existing = await create.staff(other, "owner");
		await expect(
			inviter().invite.execute({
				companyId: company.id,
				email: existing.email,
				name: "Ana",
				role: "manager",
				unitIds: [first.id],
			}),
		).rejects.toThrow("EMAIL_TAKEN");
		expect(await prisma.user.findUniqueOrThrow({ where: { id: existing.id } })).toMatchObject({
			companyId: other.id,
			role: "owner",
		});
	});
});

describe("listing staff", () => {
	test("shows only the company's staff, by name, and never customers", async () => {
		const { company, first, foreignUnit, other, second } = await scenario();
		const bia = await create.staff(company, "courier", { name: "Bia", units: [first] });
		const ana = await create.staff(company, "manager", { name: "Ana", units: [first, second] });
		await create.staff(other, "manager", { units: [foreignUnit] });
		await create.customer(company, { user: { companyId: company.id } });
		const list = await new ListStaff(prisma).execute(company.id);
		expect(list.map(({ id }) => id)).toEqual([ana.id, bia.id]);
		expect([...list[0]!.unitIds].sort()).toEqual(ids([first, second]));
	});

	test("a unit-scoped caller sees the owner and the staff of their units", async () => {
		const { company, first, second } = await scenario();
		const owner = await create.staff(company, "owner");
		const near = await create.staff(company, "kitchen", { units: [first] });
		await create.staff(company, "kitchen", { units: [second] });
		const list = new ListStaff(prisma);
		expect(ids(await list.execute(company.id, undefined, [first.id]))).toEqual(ids([owner, near]));
		expect(ids(await list.execute(company.id, ["kitchen"], [first.id]))).toEqual([near.id]);
	});

	test("the platform operator sees every company", async () => {
		const { company, first, foreignUnit, other } = await scenario();
		const here = await create.staff(company, "courier", { units: [first] });
		const there = await create.staff(other, "courier", { units: [foreignUnit] });
		expect(ids(await new ListStaff(prisma).execute(null))).toEqual(
			expect.arrayContaining(ids([here, there])),
		);
		expect(ids(await new ListCouriers(prisma).execute(null))).toEqual(
			expect.arrayContaining(ids([here, there])),
		);
	});

	test("couriers are limited to the company and to the given units", async () => {
		const { company, first, foreignUnit, other, second } = await scenario();
		const near = await create.staff(company, "courier", { units: [first] });
		const far = await create.staff(company, "courier", { units: [second] });
		await create.staff(company, "kitchen", { units: [first] });
		await create.staff(other, "courier", { units: [foreignUnit] });
		const list = new ListCouriers(prisma);
		expect(ids(await list.execute(company.id))).toEqual(ids([near, far]));
		expect(await list.execute(company.id, [first.id])).toMatchObject([{ id: near.id, unitIds: [first.id] }]);
	});
});

describe("changing a role", () => {
	test("changes staff of the company and keeps their units", async () => {
		const { company, first } = await scenario();
		const staff = await create.staff(company, "kitchen", { units: [first] });
		expect(
			await new UpdateStaffRole(prisma).execute({
				companyId: company.id,
				role: "courier",
				staffId: staff.id,
			}),
		).toMatchObject({ role: "courier", unitIds: [first.id] });
		expect(await roleOf(staff.id)).toBe("courier");
	});

	test("refuses owners, other companies, a missing company and units outside the scope", async () => {
		const { company, first, other, second } = await scenario();
		const staff = await create.staff(company, "kitchen", { units: [second] });
		const owner = await create.staff(company, "owner");
		const unitOwner = await create.staff(company, "unitOwner", { units: [first] });
		const update = new UpdateStaffRole(prisma);
		const attempts = [
			[{ companyId: company.id, role: "manager", staffId: owner.id }],
			[{ companyId: company.id, role: "manager", staffId: unitOwner.id }],
			[{ companyId: other.id, role: "manager", staffId: staff.id }],
			[{ companyId: null, role: "manager", staffId: staff.id }],
			[{ companyId: null, role: "manager", staffId: (await create.staff(null, "courier")).id }],
			[{ companyId: company.id, role: "manager", staffId: staff.id }, [first.id]],
		] as Parameters<UpdateStaffRole["execute"]>[];
		for (const attempt of attempts)
			await expect(update.execute(...attempt)).rejects.toThrow("STAFF_NOT_FOUND");
		expect([await roleOf(owner.id), await roleOf(unitOwner.id), await roleOf(staff.id)]).toEqual([
			"owner",
			"unitOwner",
			"kitchen",
		]);
		await update.execute({ companyId: company.id, role: "manager", staffId: staff.id }, [second.id]);
		expect(await roleOf(staff.id)).toBe("manager");
	});
});

describe("assigning units", () => {
	test("replaces every unit, ignoring repeats", async () => {
		const { company, first, second } = await scenario();
		const staff = await create.staff(company, "manager", { units: [first] });
		const result = await new UpdateStaffUnits(prisma).execute({
			companyId: company.id,
			staffId: staff.id,
			unitIds: [second.id, second.id],
		});
		expect(result.unitIds).toEqual([second.id]);
		expect(await unitsOf(staff.id)).toEqual([second.id]);
	});

	test("a unit-scoped caller leaves the units outside their scope untouched", async () => {
		const { company, first, second } = await scenario();
		const third = await create.unit(company);
		const staff = await create.staff(company, "courier", { units: [first, second] });
		const result = await new UpdateStaffUnits(prisma).execute(
			{ companyId: company.id, staffId: staff.id, unitIds: [third.id] },
			undefined,
			[first.id, third.id],
		);
		expect([...result.unitIds].sort()).toEqual(ids([second, third]));
		expect(await unitsOf(staff.id)).toEqual(ids([second, third]));
	});

	test("refuses who the caller cannot manage and keeps their units", async () => {
		const { company, first, other, second } = await scenario();
		const unitOwner = await create.staff(company, "unitOwner", { units: [first] });
		const courier = await create.staff(company, "courier", { units: [second] });
		const update = new UpdateStaffUnits(prisma);
		const to = (staff: { id: string }, companyId: string | null = company.id) => ({
			companyId,
			staffId: staff.id,
			unitIds: [first.id],
		});
		await expect(update.execute(to(unitOwner), undefined, [first.id])).rejects.toThrow("STAFF_NOT_FOUND");
		await expect(update.execute(to(unitOwner), ["kitchen", "courier"])).rejects.toThrow("STAFF_NOT_FOUND");
		await expect(update.execute(to(courier), undefined, [first.id])).rejects.toThrow("STAFF_NOT_FOUND");
		await expect(update.execute(to(courier, other.id))).rejects.toThrow("STAFF_NOT_FOUND");
		await expect(update.execute(to(courier, null))).rejects.toThrow("NO_COMPANY");
		expect(await unitsOf(courier.id)).toEqual([second.id]);
		await update.execute({ ...to(unitOwner), unitIds: [second.id] });
		expect(await unitsOf(unitOwner.id)).toEqual([second.id]);
	});

	test("refuses a unit of another company and keeps the previous ones", async () => {
		const { company, first, foreignUnit } = await scenario();
		const staff = await create.staff(company, "courier", { units: [first] });
		await expect(
			new UpdateStaffUnits(prisma).execute({
				companyId: company.id,
				staffId: staff.id,
				unitIds: [foreignUnit.id],
			}),
		).rejects.toThrow("UNIT_NOT_FOUND");
		expect(await unitsOf(staff.id)).toEqual([first.id]);
	});
});

describe("removing staff", () => {
	const exists = async (id: string) => (await prisma.user.count({ where: { id } })) === 1;

	test("removes the account of someone from the company", async () => {
		const { company, first } = await scenario();
		const staff = await create.staff(company, "unitOwner", { units: [first] });
		await new RemoveStaff(prisma).execute(company.id, staff.id);
		expect(await exists(staff.id)).toBe(false);
	});

	test("a unit-scoped caller removes only operational staff of their units", async () => {
		const { company, first, second } = await scenario();
		const unitOwner = await create.staff(company, "unitOwner", { units: [first] });
		const far = await create.staff(company, "kitchen", { units: [second] });
		const near = await create.staff(company, "kitchen", { units: [first] });
		const remove = new RemoveStaff(prisma);
		for (const { id } of [unitOwner, far]) {
			await expect(remove.execute(company.id, id, false, [first.id])).rejects.toThrow("STAFF_NOT_FOUND");
			expect(await exists(id)).toBe(true);
		}
		await remove.execute(company.id, near.id, false, [first.id]);
		expect(await exists(near.id)).toBe(false);
	});

	test("without a company only the platform operator removes", async () => {
		const { company, first, other } = await scenario();
		const staff = await create.staff(company, "courier", { units: [first] });
		const remove = new RemoveStaff(prisma);
		await expect(remove.execute(other.id, staff.id)).rejects.toThrow("STAFF_NOT_FOUND");
		await expect(remove.execute(null, staff.id)).rejects.toThrow("STAFF_NOT_FOUND");
		expect(await exists(staff.id)).toBe(true);
		// Deleting a company leaves its staff without one: that must not match a caller without a company.
		const orphan = await create.staff(null, "manager");
		await expect(remove.execute(null, orphan.id)).rejects.toThrow("STAFF_NOT_FOUND");
		expect(await exists(orphan.id)).toBe(true);
		await remove.execute(null, staff.id, true);
		expect(await exists(staff.id)).toBe(false);
	});
});

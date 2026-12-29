import { afterEach, describe, expect, test } from "bun:test";
import {
	CreateCustomerAddress,
	DeleteCustomerAddress,
	GetCustomer,
	GetMyCustomer,
	ListCustomers,
	UpdateCustomerAddress,
	UpdateMyCustomer,
	UpdateNotificationPreferences,
	UpsertCustomer,
} from "../../src/modules/customers/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

const CPF = "52998224725";
const OTHER_CPF = "11144477735";
const home = { addressLine: "Rua Um", number: "10", zipCode: "50000000" };
const ids = (rows: { id: string }[]) => rows.map(({ id }) => id);
const defaults = async (customerId: string) =>
	(await prisma.address.findMany({ where: { customerId, isDefault: true } })).map(({ number }) => number);
const companies = async () => [await create.company(), await create.company()] as const;

describe("registering at checkout", () => {
	test("the same person and CPF register once in each company", async () => {
		const [company, other] = await companies();
		const { user, id } = await create.customer(other, { cpf: CPF });
		const upsert = new UpsertCustomer(prisma);
		const saved = await upsert.execute(user.id, {
			address: home,
			cpf: CPF,
			name: "Maria Souza",
			slug: company.slug,
		});
		expect(saved).toMatchObject({
			addresses: [{ ...home, city: null, complement: null, isDefault: true, latitude: null, state: null }],
			companyId: company.id,
			cpf: CPF,
		});
		expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
			name: "Maria Souza",
		});
		expect(await prisma.address.count({ where: { customerId: id } })).toBe(0);
	});

	test("registering again keeps the CPF when it is not sent and moves the default address", async () => {
		const company = await create.company();
		const customer = await create.customer(company, { cpf: CPF });
		await create.address(customer, { number: "1" });
		const full = {
			...home,
			city: "Recife",
			complement: "Ap 2",
			latitude: -8.05,
			longitude: -34.9,
			neighborhood: "Centro",
			reference: "Praça",
			state: "PE",
		};
		const saved = await new UpsertCustomer(prisma).execute(customer.userId, {
			address: full,
			name: "Maria",
			slug: company.slug,
		});
		expect(saved).toMatchObject({ addresses: [full, { number: "1" }], cpf: CPF, id: customer.id });
		expect(await defaults(customer.id)).toEqual(["10"]);
	});

	test("a CPF of another customer of the company is refused and nothing changes", async () => {
		const company = await create.company();
		await create.customer(company, { cpf: CPF });
		const customer = await create.customer(company);
		const input = { address: home, cpf: CPF, name: "Outro Nome", slug: company.slug };
		await expect(new UpsertCustomer(prisma).execute(customer.userId, input)).rejects.toThrow(
			"ACCOUNT_ALREADY_EXISTS",
		);
		await expect(
			new UpdateMyCustomer(prisma).execute(customer.userId, { cpf: CPF, phone: "1", slug: company.slug }),
		).rejects.toThrow("ACCOUNT_ALREADY_EXISTS");
		expect(
			await prisma.customer.findUniqueOrThrow({
				include: { addresses: true, user: true },
				where: { id: customer.id },
			}),
		).toMatchObject({ addresses: [], cpf: null, phone: null, user: { name: "Maria Silva" } });
	});

	test("an invalid CPF or an unknown company registers nobody", async () => {
		const company = await create.company();
		const { user } = await create.customer(await create.company());
		const upsert = new UpsertCustomer(prisma);
		await expect(
			upsert.execute(user.id, { address: home, cpf: "11111111111", name: "Maria", slug: company.slug }),
		).rejects.toThrow("INVALID_CPF");
		const unknown = { cpf: CPF, phone: "5581999999999", slug: "unknown" };
		await expect(new UpdateMyCustomer(prisma).execute(user.id, unknown)).rejects.toThrow("COMPANY_NOT_FOUND");
		await expect(
			new CreateCustomerAddress(prisma).execute(user.id, { ...home, slug: "unknown" }),
		).rejects.toThrow("COMPANY_NOT_FOUND");
		expect(await prisma.customer.count({ where: { userId: user.id } })).toBe(1);
	});
});

describe("own profile", () => {
	test("is the one of the company, without deleted addresses and with the default first", async () => {
		const [company, other] = await companies();
		const customer = await create.customer(company);
		const twin = await create.customer(other, { userId: customer.userId });
		await create.address(customer, { isDefault: false, number: "1" });
		await create.address(customer, { number: "2" });
		await create.address(customer, { deletedAt: new Date(), isDefault: false, number: "3" });
		await create.address(twin, { number: "4" });
		const mine = await new GetMyCustomer(prisma).execute(customer.userId, company.slug);
		expect(mine?.addresses.map(({ number }) => number)).toEqual(["2", "1"]);
		const third = await create.company();
		expect(await new GetMyCustomer(prisma).execute(customer.userId, third.slug)).toBeNull();
	});

	test("changing contact data touches neither the login nor the other company", async () => {
		const [company, other] = await companies();
		const customer = await create.customer(company);
		const twin = await create.customer(other, {
			cpf: OTHER_CPF,
			phone: "5581900000000",
			userId: customer.userId,
		});
		const saved = await new UpdateMyCustomer(prisma).execute(customer.userId, {
			cpf: CPF,
			phone: "5581911111111",
			slug: company.slug,
		});
		expect(saved).toMatchObject({ cpf: CPF, id: customer.id, phone: "5581911111111" });
		expect(
			await prisma.customer.findUniqueOrThrow({ include: { user: true }, where: { id: twin.id } }),
		).toMatchObject({
			cpf: OTHER_CPF,
			phone: "5581900000000",
			user: { phoneNumber: customer.user.phoneNumber },
		});
	});
});

describe("addresses", () => {
	test("the first one is always the default; the next ones only when asked", async () => {
		const company = await create.company();
		const customer = await create.customer(company);
		const add = (number: string, isDefault?: boolean) =>
			new CreateCustomerAddress(prisma).execute(customer.userId, {
				...home,
				isDefault,
				number,
				slug: company.slug,
			});
		await add("1", false);
		expect(await defaults(customer.id)).toEqual(["1"]);
		await add("2", false);
		expect(await defaults(customer.id)).toEqual(["1"]);
		await add("3");
		expect(await defaults(customer.id)).toEqual(["3"]);
		await add("4", true);
		expect(await defaults(customer.id)).toEqual(["4"]);
	});

	test("optional details are stored, and left empty when omitted", async () => {
		const company = await create.company();
		const { user } = await create.customer(await create.company());
		const details = {
			city: "Recife",
			complement: "Ap 2",
			label: "Casa",
			latitude: -8.05,
			longitude: -34.9,
			neighborhood: "Centro",
			reference: "Praça",
			state: "PE",
		};
		const add = new CreateCustomerAddress(prisma);
		await add.execute(user.id, { ...home, isDefault: true, slug: company.slug });
		const saved = await add.execute(user.id, { ...home, ...details, isDefault: false, slug: company.slug });
		const empty = Object.fromEntries(Object.keys(details).map(key => [key, null]));
		expect(saved.addresses).toMatchObject([empty, details]);
	});

	test("editing changes the address and, when asked, moves the default", async () => {
		const [company, other] = await companies();
		const customer = await create.customer(company);
		const twin = await create.customer(other, { userId: customer.userId });
		await create.address(twin, { number: "9" });
		await create.address(customer, { number: "1" });
		const { id } = await create.address(customer, { isDefault: false, number: "2" });
		const update = new UpdateCustomerAddress(prisma);
		await update.execute(customer.userId, id, { number: "22" });
		expect(await defaults(customer.id)).toEqual(["1"]);
		const saved = await update.execute(customer.userId, id, { isDefault: true });
		expect(saved.addresses).toMatchObject([
			{ isDefault: true, number: "22" },
			{ isDefault: false, number: "1" },
		]);
		expect(await defaults(twin.id)).toEqual(["9"]);
	});

	test("deleting the default promotes the most recent one left", async () => {
		const customer = await create.customer(await create.company());
		const add = (number: string, minute: number, isDefault = false) =>
			create.address(customer, { createdAt: new Date(2026, 0, 1, 0, minute), isDefault, number });
		const [oldest, , newest] = [await add("1", 1, true), await add("2", 2), await add("3", 3)];
		const remove = new DeleteCustomerAddress(prisma);
		await remove.execute(customer.userId, oldest.id);
		expect(await defaults(customer.id)).toEqual(["3"]);
		await remove.execute(customer.userId, newest.id);
		expect(await defaults(customer.id)).toEqual(["2"]);
		expect(await prisma.address.count({ where: { customerId: customer.id, deletedAt: null } })).toBe(1);
	});

	test("deleting another one keeps the default, and the last one leaves none", async () => {
		const customer = await create.customer(await create.company());
		const chosen = await create.address(customer, { number: "1" });
		const spare = await create.address(customer, { isDefault: false, number: "2" });
		const remove = new DeleteCustomerAddress(prisma);
		await remove.execute(customer.userId, spare.id);
		expect(await defaults(customer.id)).toEqual(["1"]);
		await remove.execute(customer.userId, chosen.id);
		expect(await defaults(customer.id)).toEqual([]);
	});

	test("the address of someone else or already deleted is neither edited nor deleted", async () => {
		const company = await create.company();
		const [owner, stranger] = [await create.customer(company), await create.customer(company)];
		const address = await create.address(owner, { number: "1" });
		const deleted = await create.address(owner, { deletedAt: new Date(), isDefault: false });
		for (const [userId, id] of [
			[stranger.userId, address.id],
			[owner.userId, deleted.id],
		] as const) {
			await expect(new UpdateCustomerAddress(prisma).execute(userId, id, { number: "7" })).rejects.toThrow(
				"CUSTOMER_NOT_FOUND",
			);
			await expect(new DeleteCustomerAddress(prisma).execute(userId, id)).rejects.toThrow(
				"CUSTOMER_NOT_FOUND",
			);
		}
		expect(await prisma.address.findUniqueOrThrow({ where: { id: address.id } })).toMatchObject({
			deletedAt: null,
			number: "1",
		});
	});
});

describe("customers in the panel", () => {
	/** Two paid orders at different units, plus orders that never got paid. */
	async function buyer(company: { id: string }) {
		const [first, second] = [await create.unit(company), await create.unit(company)];
		const customer = await create.customer(company, { cpf: CPF, phone: "5581977776666" });
		const at = (day: number) => new Date(2026, 0, day);
		const order = await create.order(
			{ customer, unit: first },
			{ createdAt: at(1), status: "entregue", subtotal: 1000 },
		);
		await create.order({ customer, unit: second }, { createdAt: at(2), status: "entregue", subtotal: 2001 });
		const cancelled = await create.order(
			{ customer, unit: first },
			{ createdAt: at(3), status: "cancelado" },
		);
		await create.payment(cancelled, { status: "failed" });
		await create.order({ customer, unit: first }, { createdAt: at(4), status: "falta_de_pagamento" });
		await prisma.cashbackLedger.createMany({
			data: [300, -100].map(amount => ({
				amount,
				customerId: customer.id,
				orderId: order.id,
				type: "accrual",
			})),
		});
		return { at, customer, first, second };
	}

	test("metrics count paid orders only, at the units the caller may see", async () => {
		const company = await create.company();
		const { at, customer, first, second } = await buyer(company);
		const all = {
			averageTicket: 1501,
			cashbackBalance: 200,
			lastOrderAt: at(2),
			orderCount: 2,
			totalSpent: 3001,
		};
		const scoped = { averageTicket: 1000, lastOrderAt: at(1), orderCount: 1, totalSpent: 1000 };
		const get = new GetCustomer(prisma);
		const list = new ListCustomers(prisma);
		expect(await get.execute(company.id, customer.id)).toMatchObject({ ...all, name: "Maria Silva" });
		expect(await get.execute(company.id, customer.id, [first.id])).toMatchObject(scoped);
		expect(await list.execute(company.id, {})).toMatchObject({ items: [all], total: 1 });
		expect(await list.execute(company.id, {}, [first.id])).toMatchObject({ items: [scoped], total: 1 });
		expect(await list.execute(company.id, {}, [first.id, second.id])).toMatchObject({ items: [all] });
	});

	test("who never bought at a unit is hidden from it", async () => {
		const company = await create.company();
		const { customer } = await buyer(company);
		const empty = await create.unit(company);
		await expect(new GetCustomer(prisma).execute(company.id, customer.id, [empty.id])).rejects.toThrow(
			"CUSTOMER_NOT_FOUND",
		);
		expect(await new ListCustomers(prisma).execute(company.id, {}, [empty.id])).toMatchObject({
			items: [],
			total: 0,
		});
	});

	test("a customer without orders or name has empty metrics, not an error", async () => {
		const company = await create.company();
		const customer = await create.customer(company, { user: { name: null } });
		const empty = {
			averageTicket: 0,
			cashbackBalance: 0,
			lastOrderAt: null,
			name: "",
			orderCount: 0,
			totalSpent: 0,
		};
		expect(await new GetCustomer(prisma).execute(company.id, customer.id)).toMatchObject(empty);
		expect((await new ListCustomers(prisma).execute(company.id, {})).items).toMatchObject([empty]);
	});

	test("customers of another company are not shown; the platform operator sees both", async () => {
		const [company, other] = await companies();
		const [mine, foreign] = [await create.customer(company), await create.customer(other)];
		const get = new GetCustomer(prisma);
		const list = new ListCustomers(prisma);
		await expect(get.execute(company.id, foreign.id)).rejects.toThrow("CUSTOMER_NOT_FOUND");
		expect(ids((await list.execute(company.id, {})).items)).toEqual([mine.id]);
		expect((await get.execute(null, foreign.id)).id).toBe(foreign.id);
		const everyone = ids((await list.execute(null, { pageSize: 1000 })).items);
		expect(everyone).toEqual(expect.arrayContaining([mine.id, foreign.id]));
	});

	test("the search matches CPF, phone, email and name, in any letter case", async () => {
		const [company, other] = await companies();
		const { customer } = await buyer(company);
		await create.customer(company, { user: { name: "João" } });
		await create.customer(other, { cpf: CPF });
		for (const search of [CPF.slice(0, 5), "97777", ` ${customer.user.email.toUpperCase()} `, "maria"])
			expect(ids((await new ListCustomers(prisma).execute(company.id, { search })).items)).toEqual([
				customer.id,
			]);
		expect((await new ListCustomers(prisma).execute(company.id, { search: " " })).total).toBe(2);
	});

	test("pages go from the newest to the oldest", async () => {
		const company = await create.company();
		const rows = [];
		for (const day of [1, 2, 3])
			rows.push(await create.customer(company, { createdAt: new Date(2026, 0, day) }));
		const page = (number: number) =>
			new ListCustomers(prisma).execute(company.id, { page: number, pageSize: 2 });
		expect(await page(1)).toMatchObject({ items: [{ id: rows[2]!.id }, { id: rows[1]!.id }], total: 3 });
		expect(await page(2)).toMatchObject({ items: [{ id: rows[0]!.id }], page: 2, pageSize: 2, total: 3 });
	});
});

describe("notification preferences", () => {
	const slug = process.env.COMPANY_SLUG;
	afterEach(() => {
		process.env.COMPANY_SLUG = slug;
	});

	test("belong to the deployed company, and WhatsApp needs its connected number", async () => {
		const [company, other] = await companies();
		const customer = await create.customer(company);
		const twin = await create.customer(other, { userId: customer.userId });
		const save = () =>
			new UpdateNotificationPreferences(prisma).execute(customer.userId, { email: false, whatsApp: true });
		process.env.COMPANY_SLUG = company.slug;
		expect(await save()).toMatchObject({ notificationEmail: false, notificationWhatsApp: false });
		await prisma.companyWhatsAppConnection.create({
			data: { companyId: company.id, connectedPhone: "+5581999999999", sessionName: company.slug },
		});
		expect(await save()).toMatchObject({ notificationEmail: false, notificationWhatsApp: true });
		expect(await prisma.customer.findUniqueOrThrow({ where: { id: twin.id } })).toMatchObject({
			notificationEmail: true,
			notificationWhatsApp: true,
		});
	});
});

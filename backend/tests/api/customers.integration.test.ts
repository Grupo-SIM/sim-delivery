import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Api, startApi } from "../support/api";
import * as create from "../support/factories";
import { cpf, prisma } from "../support/factories";

type Company = Awaited<ReturnType<typeof create.company>>;
type Customer = Awaited<ReturnType<typeof create.customer>>;

let api: Api;
let other: Company;
beforeAll(async () => {
	api = await startApi();
	other = await create.company();
}, 90_000);
afterAll(() => api?.stop());

const MINUTE = 60_000;
const address = { addressLine: "Rua Três", number: "30", zipCode: "50060000" };
/** What is stored of the customer, to compare before and after a refusal. */
const stored = (id: string) =>
	prisma.customer.findUnique({
		include: { addresses: { orderBy: { createdAt: "asc" } }, user: true },
		where: { id },
	});
const recordsOf = (userId: string) => prisma.customer.count({ where: { userId } });

describe("GET /customers/me", () => {
	const get = "GET /customers/me";

	test("shows the record in this store, with the default address first and without the deleted ones", async () => {
		const { call, customer, user } = await api.asCustomer({ cpf: cpf() });
		await create.address(customer, { addressLine: "Antiga", isDefault: false });
		await create.address(customer, { addressLine: "Padrão" });
		await create.address(customer, { addressLine: "Apagada", deletedAt: new Date(), isDefault: false });
		await create.customer(other, { cpf: cpf(), userId: user.id });
		const { body } = await call(get, { query: { slug: api.company.slug } });
		expect(body).toMatchObject({ cpf: customer.cpf, id: customer.id });
		expect(body.addresses.map((each: { addressLine: string }) => each.addressLine)).toEqual([
			"Padrão",
			"Antiga",
		]);
	});

	test("an account that never bought here has no record yet", async () => {
		const customer = await create.customer(other);
		const { call } = await api.signIn(customer.user.email);
		const { body, status } = await call(get, { query: { slug: api.company.slug } });
		expect(status).toBe(200);
		expect(body?.id).toBeUndefined();
	});

	test("the store must be named, and nobody signed in is refused", async () => {
		const { call } = await api.asCustomer();
		expect((await call(get)).status).toBe(422);
		expect((await api.visitor.call(get, { query: { slug: api.company.slug } })).status).toBe(401);
	});
});

describe("POST /customers/me", () => {
	const post = "POST /customers/me";
	const body = (data: object = {}) => ({ address, name: "Ana Souza", slug: api.company.slug, ...data });

	test("creates the record of a new account, with its name and first address", async () => {
		const staff = await api.as("owner");
		const document = cpf();
		const { body: created, status } = await staff.call(post, { body: body({ cpf: document }) });
		expect(status).toBe(200);
		expect(await stored(created.id)).toMatchObject({
			addresses: [{ ...address, isDefault: true }],
			companyId: api.company.id,
			cpf: document,
			// Buying does not change the access of the account.
			user: { companyId: api.company.id, name: "Ana Souza", role: "owner" },
			userId: staff.user.id,
		});
	});

	test("again, it adds the address as the default and keeps the CPF", async () => {
		const { call, customer } = await api.asCustomer({ cpf: cpf() });
		await create.address(customer);
		expect((await call(post, { body: body() })).body.addresses).toHaveLength(2);
		const after = await stored(customer.id);
		expect(after).toMatchObject({ cpf: customer.cpf });
		expect(after!.addresses.map(({ addressLine, isDefault }) => [addressLine, isDefault])).toEqual([
			["Rua Dois", false],
			["Rua Três", true],
		]);
	});

	test("the CPF is kept as digits, so it cannot be repeated by typing it another way", async () => {
		const document = cpf();
		const [first, second] = [await api.asCustomer(), await api.asCustomer()];
		await first.call(post, { body: body({ cpf: document }) });
		const masked = document.replace(/(...)(...)(...)(..)/, "$1.$2.$3-$4");
		const before = await stored(second.customer.id);
		expect(await second.call(post, { body: body({ cpf: masked }) })).toMatchObject({
			body: { error: "ACCOUNT_ALREADY_EXISTS" },
			status: 409,
		});
		expect(await stored(second.customer.id)).toEqual(before);
		await second.call(post, { body: body({ cpf: cpf().replace(/(...)(...)(...)(..)/, "$1.$2.$3-$4") }) });
		expect((await stored(second.customer.id))!.cpf).toMatch(/^\d{11}$/);
	});

	test("an empty CPF counts as none, for any number of customers", async () => {
		for (const { call, customer } of [await api.asCustomer(), await api.asCustomer()]) {
			expect((await call(post, { body: body({ cpf: "" }) })).status).toBe(200);
			expect((await stored(customer.id))!.cpf).toBeNull();
		}
	});

	test("the same person may be a customer of two stores, each with its own data", async () => {
		const { call, customer, user } = await api.asCustomer();
		await call(post, { body: body({ cpf: cpf(), slug: other.slug }) });
		expect(await recordsOf(user.id)).toBe(2);
		expect(await stored(customer.id)).toMatchObject({ addresses: [], cpf: null });
	});

	test("an invalid request, or a store that does not exist, creates nothing", async () => {
		const { call, user } = await api.as("owner");
		const refusals: [object, number][] = [
			[{ cpf: "11111111111" }, 422],
			[{ name: "" }, 422],
			[{ address: { ...address, zipCode: "123" } }, 422],
			[{ address: undefined }, 422],
			[{ slug: "nenhuma" }, 404],
		];
		for (const [data, status] of refusals)
			expect((await call(post, { body: body(data) })).status).toBe(status);
		expect(await recordsOf(user.id)).toBe(0);
		expect((await api.visitor.call(post, { body: body() })).status).toBe(401);
	});
});

describe("PATCH /customers/me", () => {
	const patch = "PATCH /customers/me";
	const body = (data: object = {}) => ({
		cpf: cpf(),
		phone: "5581911112222",
		slug: api.company.slug,
		...data,
	});

	test("changes the contact in this store only, never the phone used to sign in", async () => {
		const { call, customer, user } = await api.asCustomer({ cpf: cpf() });
		const elsewhere = await create.customer(other, { cpf: cpf(), userId: user.id });
		// The number of someone else's login is still a valid contact.
		const { user: neighbor } = await create.customer(api.company);
		const data = body({ phone: neighbor.phoneNumber });
		expect((await call(patch, { body: data })).status).toBe(200);
		expect(await stored(customer.id)).toMatchObject({
			cpf: data.cpf,
			phone: neighbor.phoneNumber,
			user: { phoneNumber: user.phoneNumber, phoneNumberVerified: true },
		});
		expect(await stored(elsewhere.id)).toMatchObject({ cpf: elsewhere.cpf, phone: null });
	});

	test("the CPF of another customer of the store is refused, and both stay as they were", async () => {
		const { cpf: taken, id } = await create.customer(api.company, { cpf: cpf() });
		const { call, customer } = await api.asCustomer({ cpf: cpf(), phone: "5581933334444" });
		expect(await call(patch, { body: body({ cpf: taken }) })).toMatchObject({
			body: { error: "ACCOUNT_ALREADY_EXISTS" },
			status: 409,
		});
		expect(await stored(customer.id)).toMatchObject({ cpf: customer.cpf, phone: customer.phone });
		expect(await stored(id)).toMatchObject({ cpf: taken });
		// The same person can be a customer of another store.
		const { cpf: elsewhere } = await create.customer(other, { cpf: cpf() });
		expect((await call(patch, { body: body({ cpf: elsewhere }) })).status).toBe(200);
	});

	test("invalid data changes nothing", async () => {
		const { call, customer } = await api.asCustomer({ cpf: cpf() });
		const refusals: [object, number][] = [
			[{ cpf: "11111111111" }, 422],
			[{ cpf: "123" }, 422],
			[{ phone: "81911112222" }, 422],
			[{ slug: "nenhuma" }, 404],
		];
		for (const [data, status] of refusals)
			expect((await call(patch, { body: body(data) })).status).toBe(status);
		expect(await stored(customer.id)).toMatchObject({ cpf: customer.cpf, phone: null });
		expect((await api.visitor.call(patch, { body: body() })).status).toBe(401);
	});
});

describe("addresses of the customer", () => {
	const post = "POST /customers/me/addresses";
	const patch = "PATCH /customers/me/addresses/{addressId}";
	const remove = "DELETE /customers/me/addresses/{addressId}";
	// The database timestamp has millisecond precision, so addresses created in the same
	// millisecond tie on createdAt; sort by line to compare without depending on that order.
	const lines = async ({ id }: Customer | { id: string }) =>
		[...(await stored(id))!.addresses]
			.sort((a, b) => a.addressLine.localeCompare(b.addressLine))
			.map(({ addressLine, deletedAt, isDefault }) => ({
				addressLine,
				deleted: deletedAt !== null,
				isDefault,
			}));

	test("a new one becomes the default, unless told otherwise", async () => {
		const { call, customer } = await api.asCustomer();
		const add = (data: object) => call(post, { body: { ...address, slug: api.company.slug, ...data } });
		// The first one is always the default.
		expect((await add({ addressLine: "A", isDefault: false })).status).toBe(200);
		await add({ addressLine: "B", label: "Trabalho" });
		const { body } = await add({ addressLine: "C", isDefault: false });
		expect(body.addresses[0]).toMatchObject({ addressLine: "B", label: "Trabalho" });
		expect(await lines(customer)).toEqual([
			{ addressLine: "A", deleted: false, isDefault: false },
			{ addressLine: "B", deleted: false, isDefault: true },
			{ addressLine: "C", deleted: false, isDefault: false },
		]);
	});

	test("an invalid one, or of a store that does not exist, is not saved", async () => {
		const { call, customer } = await api.asCustomer();
		const add = (data: object) => call(post, { body: { ...address, slug: api.company.slug, ...data } });
		expect((await add({ zipCode: "50060-000" })).status).toBe(422);
		expect((await add({ number: "" })).status).toBe(422);
		expect((await add({ slug: "nenhuma" })).status).toBe(404);
		expect((await api.visitor.call(post, { body: { ...address, slug: api.company.slug } })).status).toBe(401);
		expect(await lines(customer)).toEqual([]);
	});

	test("editing changes only what was sent, and choosing the default unmarks the other", async () => {
		const { call, customer } = await api.asCustomer();
		await create.address(customer, { addressLine: "A" });
		const second = await create.address(customer, { addressLine: "B", isDefault: false });
		const { body, status } = await call(patch, {
			body: { isDefault: true, number: "99" },
			params: { addressId: second.id },
		});
		expect(status).toBe(200);
		expect(body.addresses[0]).toMatchObject({ addressLine: "B", number: "99", zipCode: second.zipCode });
		expect(await lines(customer)).toEqual([
			{ addressLine: "A", deleted: false, isDefault: false },
			{ addressLine: "B", deleted: false, isDefault: true },
		]);
		const invalid = await call(patch, { body: { zipCode: "1" }, params: { addressId: second.id } });
		expect(invalid.status).toBe(422);
		const after = (await stored(customer.id))!.addresses.find(each => each.addressLine === "B");
		expect(after).toMatchObject({ zipCode: second.zipCode });
	});

	test("deleting keeps it for the orders already made, and the newest one left becomes the default", async () => {
		const { call, customer } = await api.asCustomer();
		const old = new Date(Date.now() - 5 * MINUTE);
		await create.address(customer, { addressLine: "A", createdAt: old, isDefault: false });
		await create.address(customer, { addressLine: "B", isDefault: false });
		const { id } = await create.address(customer, { addressLine: "C" });
		expect(await call(remove, { params: { addressId: id } })).toMatchObject({
			body: { ok: true },
			status: 200,
		});
		expect(await lines(customer)).toEqual([
			{ addressLine: "A", deleted: false, isDefault: false },
			{ addressLine: "B", deleted: false, isDefault: true },
			{ addressLine: "C", deleted: true, isDefault: false },
		]);
		// A deleted address can be neither edited nor deleted again.
		expect((await call(remove, { params: { addressId: id } })).status).toBe(404);
		expect((await call(patch, { body: { number: "1" }, params: { addressId: id } })).status).toBe(404);
	});

	test("the address of another customer, of this store or another, can be neither changed nor deleted", async () => {
		const { call } = await api.asCustomer();
		for (const company of [api.company, other]) {
			const owner = await create.customer(company);
			const { id: addressId } = await create.address(owner);
			const before = await stored(owner.id);
			const params = { addressId };
			expect(await call(patch, { body: { isDefault: true, number: "1" }, params })).toMatchObject({
				body: { error: "CUSTOMER_NOT_FOUND" },
				status: 404,
			});
			expect((await call(remove, { params })).status).toBe(404);
			expect((await api.visitor.call(patch, { body: { number: "1" }, params })).status).toBe(401);
			expect((await api.visitor.call(remove, { params })).status).toBe(401);
			expect(await stored(owner.id)).toEqual(before);
		}
	});
});

describe("PATCH /customers/me/notification-preferences", () => {
	const patch = "PATCH /customers/me/notification-preferences";
	const preferences = async (id: string) => {
		const { notificationEmail, notificationWhatsApp } = (await stored(id))!;
		return { email: notificationEmail, whatsApp: notificationWhatsApp };
	};

	test("changes them in this store only; WhatsApp needs a connected number", async () => {
		const { call, customer, user } = await api.asCustomer();
		const elsewhere = await create.customer(other, { userId: user.id });
		const neighbor = await create.customer(api.company);
		await call(patch, { body: { email: false, whatsApp: true } });
		expect(await preferences(customer.id)).toEqual({ email: false, whatsApp: false });
		await prisma.companyWhatsAppConnection.create({
			data: { companyId: api.company.id, connectedPhone: "+5581900000000", sessionName: crypto.randomUUID() },
		});
		const { body } = await call(patch, { body: { email: false, whatsApp: true } });
		expect(body).toMatchObject({ notificationEmail: false, notificationWhatsApp: true });
		expect(await preferences(customer.id)).toEqual({ email: false, whatsApp: true });
		for (const { id } of [elsewhere, neighbor])
			expect(await preferences(id)).toEqual({ email: true, whatsApp: true });
	});

	test("an incomplete request, or an account that is not a customer here, changes nothing", async () => {
		const { call, customer } = await api.asCustomer();
		expect((await call(patch, { body: { email: false } })).status).toBe(422);
		expect(await preferences(customer.id)).toEqual({ email: true, whatsApp: true });
		const outsider = await create.customer(other);
		const body = { email: false, whatsApp: false };
		const signedIn = await api.signIn(outsider.user.email);
		expect((await signedIn.call(patch, { body })).status).toBe(404);
		expect(await preferences(outsider.id)).toEqual({ email: true, whatsApp: true });
		expect((await api.visitor.call(patch, { body })).status).toBe(401);
	});
});

describe("customers in the panel", () => {
	const list = "GET /customers";
	const get = "GET /customers/{customerId}";
	const ids = (body: { items: { id: string }[] }) => body.items.map(({ id }) => id);

	/** Two units, each with one paying customer; the second customer bought in both. */
	async function shop() {
		const [mine, neighbor] = [await create.unit(api.company), await create.unit(api.company)];
		const tag = crypto.randomUUID().slice(0, 8);
		const customer = (name: string, data: object = {}) =>
			create.customer(api.company, {
				cpf: cpf(),
				phone: `55819${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`,
				...data,
				user: { name: `${name} ${tag}` },
			});
		const old = new Date(Date.now() - 5 * MINUTE);
		const both = await customer("Ana", { createdAt: old });
		const elsewhere = await customer("Bia");
		const never = await customer("Carla", { createdAt: new Date(old.getTime() - MINUTE) });
		const paid = { status: "entregue" };
		await create.order({ customer: both, unit: mine }, { ...paid, subtotal: 1000 });
		await create.order({ customer: both, unit: mine }, { ...paid, createdAt: old, subtotal: 2001 });
		const last = await create.order({ customer: both, unit: neighbor }, { ...paid, subtotal: 6000 });
		await create.order({ customer: both, unit: mine }, { status: "falta_de_pagamento", subtotal: 9000 });
		await create.order({ customer: elsewhere, unit: neighbor }, paid);
		await prisma.cashbackLedger.create({
			data: { amount: 150, customerId: both.id, orderId: last.id, type: "accrual" },
		});
		return { both, elsewhere, mine, neighbor, never, tag };
	}

	test("the owner sees every customer of the store, the newest first, by page", async () => {
		const { both, elsewhere, never, tag } = await shop();
		const foreign = await create.customer(other, { user: { name: `Dora ${tag}` } });
		const { call } = await api.as("owner");
		const query = { search: tag };
		const { body } = await call(list, { query });
		expect(ids(body)).toEqual([elsewhere.id, both.id, never.id]);
		expect(ids(body)).not.toContain(foreign.id);
		expect(body.items[1]).toMatchObject({
			averageTicket: 3000,
			cashbackBalance: 150,
			email: both.user.email,
			orderCount: 3,
			totalSpent: 9001,
		});
		expect(body.items[2]).toMatchObject({ averageTicket: 0, lastOrderAt: null, orderCount: 0 });
		const second = await call(list, { query: { ...query, page: 2, pageSize: 2 } });
		expect(second.body).toMatchObject({ page: 2, pageSize: 2, total: 3 });
		expect(ids(second.body)).toEqual([never.id]);
	});

	test("the search finds by name, CPF, phone and email", async () => {
		const { both } = await shop();
		const { call } = await api.as("owner");
		for (const search of [both.user.name!.toUpperCase(), both.cpf!, both.phone!, both.user.email])
			expect(ids((await call(list, { query: { search } })).body)).toEqual([both.id]);
	});

	test("the attendant sees who bought in the assigned units, counting only those orders", async () => {
		const { both, elsewhere, mine, neighbor, tag } = await shop();
		const { call } = await api.as("attendant", { units: [mine] });
		const { body, status } = await call(list, { query: { search: tag } });
		expect(status).toBe(200);
		expect(body).toMatchObject({ items: [{ id: both.id, orderCount: 2, totalSpent: 3001 }], total: 1 });
		const one = await call(get, { params: { customerId: both.id } });
		expect(one.body).toMatchObject({ averageTicket: 1501, orderCount: 2, totalSpent: 3001 });
		expect((await call(get, { params: { customerId: elsewhere.id } })).status).toBe(404);
		const query = { unitId: neighbor.id };
		expect((await call(list, { query })).status).toBe(403);
		expect((await call(get, { params: { customerId: both.id }, query })).status).toBe(403);
	});

	test("the owner filters by unit", async () => {
		const { both, mine, neighbor, tag } = await shop();
		const { call } = await api.as("owner");
		expect(ids((await call(list, { query: { search: tag, unitId: mine.id } })).body)).toEqual([both.id]);
		const inNeighbor = await call(get, {
			params: { customerId: both.id },
			query: { unitId: neighbor.id },
		});
		expect(inNeighbor.body).toMatchObject({ orderCount: 1, totalSpent: 6000 });
	});

	test("one customer comes with the addresses in use", async () => {
		const { both } = await shop();
		await create.address(both, { addressLine: "Atual" });
		await create.address(both, { addressLine: "Apagada", deletedAt: new Date() });
		const { call } = await api.as("owner");
		const { body } = await call(get, { params: { customerId: both.id } });
		expect(body).toMatchObject({ addresses: [{ addressLine: "Atual" }], cashbackBalance: 150 });
		expect(body.addresses).toHaveLength(1);
	});

	test("the customer of another store does not exist here", async () => {
		const foreign = await create.customer(other);
		for (const role of ["owner", "superAdmin"] as const) {
			const { call } = await api.as(role);
			expect(await call(get, { params: { customerId: foreign.id } })).toMatchObject({
				body: { error: "CUSTOMER_NOT_FOUND" },
				status: 404,
			});
		}
	});

	test("invalid pages are refused, and so is whoever has no access to customers", async () => {
		const { mine, both } = await shop();
		const { call } = await api.as("owner");
		for (const query of [{ page: 0 }, { pageSize: 101 }, { page: "um" }])
			expect((await call(list, { query })).status).toBe(422);
		const params = { customerId: both.id };
		for (const role of ["kitchen", "courier"] as const) {
			const staff = await api.as(role, { units: [mine] });
			expect((await staff.call(list)).status).toBe(403);
			expect((await staff.call(get, { params })).status).toBe(403);
		}
		const customer = await api.asCustomer();
		expect((await customer.call(get, { params })).status).toBe(403);
		expect((await api.visitor.call(list)).status).toBe(401);
		expect((await api.visitor.call(get, { params })).status).toBe(401);
	});
});

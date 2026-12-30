import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Caller } from "../support/api";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import { ids, listed, type Panel, startPanel } from "../support/panel";
import { until } from "../support/server";

let panel: Panel;
let kitchen: Caller;
beforeAll(async () => {
	panel = await startPanel();
	kitchen = await panel.api.as("kitchen", { units: [panel.unit] });
}, 90_000);
afterAll(() => panel?.stop());

type Order = NonNullable<Parameters<typeof create.order>[1]>;

/** Paid and ready to leave the unit, unless told otherwise. */
async function order(unit: { companyId: string; id: string }, data: Order = {}) {
	const customer = await create.customer({ id: unit.companyId });
	const address = await create.address(customer);
	return create.order(
		{ customer, unit },
		{ addressId: address.id, deliveryMethod: "delivery", status: "pronto", ...data },
	);
}
async function delivery(
	unit: { companyId: string; id: string },
	courier: { id: string },
	{ order: data, ...own }: { assignedAt?: Date; order?: Order; status?: string } = {},
) {
	const { id: orderId } = await order(unit, data);
	return prisma.delivery.create({
		data: { companyId: unit.companyId, courierId: courier.id, orderId, unitId: unit.id, ...own },
	});
}
const stored = (id: string) => prisma.delivery.findUnique({ include: { order: true }, where: { id } });
const deliveryOf = (orderId: string) => prisma.delivery.findUnique({ where: { orderId } });

describe("GET /deliveries", () => {
	const list = "GET /deliveries";

	test("shows the panel what is on the way, the latest assignment first", async () => {
		const { company, courier, foreign, foreignUnit, manager, unit } = panel;
		const product = await create.product(company, { units: [unit] });
		const older = await delivery(unit, courier.user, { assignedAt: new Date("2026-01-01") });
		const newer = await delivery(unit, courier.user, {
			assignedAt: new Date("2026-01-02"),
			order: { items: [{ product, quantity: 2 }] },
			status: "aceita",
		});
		const strange = await delivery(
			foreignUnit,
			await create.staff(foreign, "courier", { units: [foreignUnit] }),
		);
		const { body, status } = await manager.call(list);
		expect(status).toBe(200);
		expect(listed(body, older, newer, strange)).toEqual(ids(newer, older));
		expect(body.find(({ id }: { id: string }) => id === newer.id)).toMatchObject({
			courierName: courier.user.name,
			order: {
				address: { addressLine: "Rua Dois", number: "20", zipCode: "50050000" },
				customerName: "Maria Silva",
				items: [{ productName: product.title, quantity: 2 }],
				total: 2000,
			},
			unitName: unit.name,
		});
		const accepted = await manager.call(list, { query: { status: "aceita" } });
		expect(listed(accepted.body, older, newer)).toEqual([newer.id]);
	});

	test("a courier sees only their own, even when asking for a colleague's", async () => {
		const { api, courier, unit } = panel;
		const colleague = await api.as("courier", { units: [unit] });
		const [own, other] = [await delivery(unit, courier.user), await delivery(unit, colleague.user)];
		for (const query of [{}, { courierId: colleague.user.id }]) {
			const { body } = await courier.call(list, { query });
			expect(listed(body, own, other)).toEqual([own.id]);
		}
		const filtered = await panel.manager.call(list, { query: { courierId: colleague.user.id } });
		expect(listed(filtered.body, own, other)).toEqual([other.id]);
	});

	test("nobody signed in and the kitchen are refused", async () => {
		expect(await panel.statuses(list, {}, kitchen)).toEqual([401, 403]);
	});

	test("a manager does not see the deliveries of a unit not assigned", async () => {
		const { courier, manager, otherUnit, owner, unit } = panel;
		const [here, there] = [await delivery(unit, courier.user), await delivery(otherUnit, courier.user)];
		expect(listed((await manager.call(list)).body, here, there)).toEqual([here.id]);
		expect(listed((await owner.call(list)).body, here, there)).toHaveLength(2);
	});

	test("an attendant sees only the deliveries of the assigned units", async () => {
		const { api, courier, otherUnit, unit } = panel;
		const attendant = await api.as("attendant", { units: [unit] });
		const [here, there] = [await delivery(unit, courier.user), await delivery(otherUnit, courier.user)];
		expect(listed((await attendant.call(list)).body, here, there)).toEqual([here.id]);
	});
});

describe("POST /deliveries", () => {
	const assign = "POST /deliveries";

	test("an attendant hands an order to a courier of the unit, and later to another one", async () => {
		const { api, attendant, courier, unit } = panel;
		const { id: orderId } = await order(unit);
		const answer = await attendant.call(assign, { body: { courierId: courier.user.id, orderId } });
		expect(answer).toMatchObject({ body: { courierId: courier.user.id, status: "atribuida" }, status: 200 });
		const colleague = await api.as("courier", { units: [unit] });
		expect((await attendant.call(assign, { body: { courierId: colleague.user.id, orderId } })).status).toBe(
			200,
		);
		expect(await deliveryOf(orderId)).toMatchObject({
			courierId: colleague.user.id,
			id: answer.body.id,
			unitId: unit.id,
		});
	});

	test("only a courier of the unit of the order can receive it", async () => {
		const { attendant, courier, foreign, manager, otherUnit, unit } = panel;
		const { id: orderId } = await order(unit);
		const people = [
			await create.staff(panel.company, "courier", { units: [otherUnit] }),
			await create.staff(foreign, "courier"),
			attendant.user,
		];
		for (const { id: courierId } of people)
			expect(await manager.call(assign, { body: { courierId, orderId } })).toMatchObject({
				body: { error: "COURIER_NOT_AVAILABLE" },
				status: 422,
			});
		expect((await manager.call(assign, { body: { courierId: "", orderId } })).status).toBe(422);
		const request = { body: { courierId: courier.user.id, orderId } };
		expect(await panel.statuses(assign, request, courier, kitchen)).toEqual([401, 403, 403]);
		expect(await deliveryOf(orderId)).toBeNull();
	});

	test("an order to pick up, a closed one or one of another company is refused", async () => {
		const { courier, foreignUnit, manager, unit } = panel;
		const cases = [
			[await order(unit, { deliveryMethod: "pickup" }), 400, "ORDER_NOT_DELIVERY"],
			[await order(unit, { status: "cancelado" }), 422, "INVALID_TRANSITION"],
			[await order(foreignUnit), 404, "ORDER_NOT_FOUND"],
		] as const;
		for (const [{ id: orderId }, status, error] of cases) {
			const answer = await manager.call(assign, { body: { courierId: courier.user.id, orderId } });
			expect(answer).toMatchObject({ body: { error }, status });
			expect(await deliveryOf(orderId)).toBeNull();
		}
	});

	test("the order of a unit not assigned does not exist for the staff of the others", async () => {
		const { attendant, company, manager, otherUnit } = panel;
		const { id: orderId } = await order(otherUnit);
		const { id: courierId } = await create.staff(company, "courier", { units: [otherUnit] });
		for (const caller of [attendant, manager])
			expect(await caller.call(assign, { body: { courierId, orderId } })).toMatchObject({
				body: { error: "ORDER_NOT_FOUND" },
				status: 404,
			});
		expect(await deliveryOf(orderId)).toBeNull();
	});
});

describe("PATCH /deliveries/{deliveryId}/status", () => {
	const move = "PATCH /deliveries/{deliveryId}/status";
	const to = (deliveryId: string, status: string) => ({ body: { status }, params: { deliveryId } });

	test("the courier accepts, leaves and delivers, and the order follows", async () => {
		const { courier, unit } = panel;
		const { id } = await delivery(unit, courier.user);
		expect(await courier.call(move, to(id, "aceita"))).toMatchObject({
			body: { status: "aceita" },
			status: 200,
		});
		expect(await stored(id)).toMatchObject({ acceptedAt: expect.any(Date), order: { status: "pronto" } });
		expect((await courier.call(move, to(id, "a_caminho"))).status).toBe(200);
		expect(await stored(id)).toMatchObject({
			departedAt: expect.any(Date),
			order: { status: "saiu_para_entrega" },
		});
		expect((await courier.call(move, to(id, "entregue"))).status).toBe(200);
		expect(await stored(id)).toMatchObject({
			deliveredAt: expect.any(Date),
			order: { status: "entregue" },
			status: "entregue",
		});
	});

	test("a failed delivery needs a reason and keeps it", async () => {
		const { courier, unit } = panel;
		const { id } = await delivery(unit, courier.user, { status: "a_caminho" });
		for (const body of [{ status: "falhou" }, { failureReason: "   ", status: "falhou" }])
			expect(await courier.call(move, { body, params: { deliveryId: id } })).toMatchObject({
				body: { error: "FAILURE_REASON_REQUIRED" },
				status: 400,
			});
		expect(await stored(id)).toMatchObject({ failureReason: null, status: "a_caminho" });
		const answer = await courier.call(move, {
			body: { failureReason: "Cliente ausente", status: "falhou" },
			params: { deliveryId: id },
		});
		expect(answer).toMatchObject({
			body: { failureReason: "Cliente ausente", status: "falhou" },
			status: 200,
		});
		expect(await stored(id)).toMatchObject({ failureReason: "Cliente ausente", status: "falhou" });
	});

	test("leaving and delivering notify the customer by their chosen channels", async () => {
		const { courier, unit } = panel;
		const { id, orderId } = await delivery(unit, courier.user);
		await prisma.unitWhatsAppConnection.create({
			data: {
				companyId: unit.companyId,
				connectedPhone: "+5581900000000",
				sessionName: `unidade-${unit.id}`,
				unitId: unit.id,
			},
		});
		const order = await prisma.order.findUniqueOrThrow({
			include: { customer: { include: { user: true } } },
			where: { id: orderId },
		});
		const mailsFor = () =>
			panel.api.backend.mail.mails.filter(({ to }) => to === order.customer.user.email).length;
		const before = mailsFor();
		await courier.call(move, to(id, "aceita"));
		expect(await prisma.whatsAppNotification.count({ where: { orderId } })).toBe(0);
		await courier.call(move, to(id, "a_caminho"));
		await courier.call(move, to(id, "entregue"));
		const sent = await prisma.whatsAppNotification.findMany({
			orderBy: { createdAt: "asc" },
			where: { orderId },
		});
		expect(sent.map(({ orderStatus }) => orderStatus)).toEqual(["saiu_para_entrega", "entregue"]);
		await until("the delivery emails", () => mailsFor() >= before + 2);
	});

	test("a manager moves the deliveries of the unit", async () => {
		const { courier, manager, unit } = panel;
		const { id } = await delivery(unit, courier.user);
		expect((await manager.call(move, to(id, "recusada"))).status).toBe(200);
		expect(await stored(id)).toMatchObject({ order: { status: "pronto" }, status: "recusada" });
	});

	test("an attendant moves only the deliveries of the assigned units", async () => {
		const { api, courier, otherUnit, unit } = panel;
		const attendant = await api.as("attendant", { units: [unit] });
		const [mine, other] = [await delivery(unit, courier.user), await delivery(otherUnit, courier.user)];
		expect((await attendant.call(move, to(mine.id, "recusada"))).status).toBe(200);
		expect((await attendant.call(move, to(other.id, "recusada"))).status).toBe(404);
		expect(await stored(other.id)).toMatchObject({ status: "atribuida" });
	});

	test("a skipped step, an unknown status or somebody else's delivery changes nothing", async () => {
		const { api, courier, foreign, foreignUnit, manager, statuses, unit } = panel;
		const { id } = await delivery(unit, courier.user);
		const strange = await delivery(foreignUnit, await create.staff(foreign, "courier"));
		const before = [await stored(id), await stored(strange.id)];
		expect(await courier.call(move, to(id, "entregue"))).toMatchObject({
			body: { error: "INVALID_TRANSITION" },
			status: 422,
		});
		expect((await courier.call(move, to(id, "perdida"))).status).toBe(422);
		const colleague = await api.as("courier", { units: [unit] });
		expect(await statuses(move, to(id, "aceita"), colleague, kitchen)).toEqual([401, 403, 403]);
		expect(await manager.call(move, to(strange.id, "aceita"))).toMatchObject({
			body: { error: "DELIVERY_NOT_FOUND" },
			status: 404,
		});
		expect([await stored(id), await stored(strange.id)]).toEqual(before);
	});

	test("a manager does not move a delivery of a unit not assigned", async () => {
		const { courier, manager, otherUnit } = panel;
		const { id } = await delivery(otherUnit, courier.user);
		const before = await stored(id);
		expect(await manager.call(move, to(id, "aceita"))).toMatchObject({
			body: { error: "DELIVERY_NOT_FOUND" },
			status: 404,
		});
		expect(await stored(id)).toEqual(before);
	});
});

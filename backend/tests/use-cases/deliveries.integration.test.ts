import { beforeEach, describe, expect, test } from "bun:test";
import { AssignDelivery, ListDeliveries, UpdateDeliveryStatus } from "../../src/modules/deliveries/useCases";
import type { OrderStatusEmailSender } from "../../src/modules/orders/notifications/sendOrderStatusNotification";
import { orderEvents } from "../../src/shared/infra/OrderEvents";
import type { WhatsAppSender } from "../../src/shared/infra/whatsapp";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

/** A company with one unit, a courier who works there and an order to deliver. */
async function store() {
	const company = await create.company();
	const unit = await create.unit(company);
	const courier = await create.staff(company, "courier", { name: "João", units: [unit] });
	const customer = await create.customer(company);
	const address = await create.address(customer);
	const product = await create.product(company, { units: [unit] });
	const newOrder = (status = "pronto", data = {}) =>
		create.order(
			{ customer, unit },
			{
				addressId: address.id,
				deliveryMethod: "delivery",
				items: [{ product, quantity: 2 }],
				status,
				...data,
			},
		);
	return { address, company, courier, customer, newOrder, order: await newOrder(), product, unit };
}
let own: Awaited<ReturnType<typeof store>>;
let other: typeof own;
beforeEach(async () => {
	own = await store();
	other = await store();
});

const outbox: WhatsAppSender = { deliveryMode: "outbox", sendMessage: async () => {} };
const noopEmail: OrderStatusEmailSender = { send: async () => {} };
const assign = new AssignDelivery(prisma);
const update = new UpdateDeliveryStatus(prisma, outbox, noopEmail);
const find = (orderId: string) => prisma.delivery.findUnique({ where: { orderId } });
const orderStatus = async (id: string) => (await prisma.order.findUniqueOrThrow({ where: { id } })).status;
const assignTo = (courierId = own.courier.id, orderId = own.order.id) =>
	assign.execute(own.company.id, { courierId, orderId });
/** Counts the board updates of the unit while `action` runs. */
async function boardUpdates(action: () => Promise<unknown>) {
	let count = 0;
	const stop = orderEvents.subscribe(own.company.id, [own.unit.id], () => count++);
	await action();
	stop();
	return count;
}

describe("assigning a courier", () => {
	test("the courier receives the order and the board is updated", async () => {
		expect(await boardUpdates(() => assignTo())).toBe(1);
		expect(await find(own.order.id)).toMatchObject({
			companyId: own.company.id,
			courierId: own.courier.id,
			status: "atribuida",
			unitId: own.unit.id,
		});
	});

	test("changing the courier keeps a single delivery", async () => {
		const second = await create.staff(own.company, "courier", { units: [own.unit] });
		const { id } = await assignTo();
		expect(await boardUpdates(() => assignTo(second.id))).toBe(1);
		expect(await find(own.order.id)).toMatchObject({ courierId: second.id, id });
	});

	test.each([
		"recusada",
		"falhou",
	])("after a delivery marked %s, the next courier can accept it", async status => {
		const second = await create.staff(own.company, "courier", { units: [own.unit] });
		const { id } = await assignTo();
		await prisma.delivery.update({
			data: { acceptedAt: new Date(), assignedAt: new Date(0), departedAt: new Date(), status },
			where: { id },
		});
		const again = await assignTo(second.id);
		expect(again).toMatchObject({ acceptedAt: null, departedAt: null, status: "atribuida" });
		expect(again.assignedAt.getTime()).toBeGreaterThan(0);
		expect(await update.execute(own.company.id, second.id, id, { status: "aceita" }, true)).toMatchObject({
			status: "aceita",
		});
	});

	test("only an open delivery order can be assigned", async () => {
		const pickup = await own.newOrder("pronto", { deliveryMethod: "pickup" });
		await expect(assignTo(own.courier.id, pickup.id)).rejects.toMatchObject({
			message: "ORDER_NOT_DELIVERY",
		});
		for (const status of ["pagamento_pendente", "entregue", "cancelado"])
			await expect(assignTo(own.courier.id, (await own.newOrder(status)).id)).rejects.toMatchObject({
				message: "INVALID_TRANSITION",
			});
		for (const status of ["recebido", "em_preparo", "saiu_para_entrega"])
			expect(await assignTo(own.courier.id, (await own.newOrder(status)).id)).toMatchObject({
				status: "atribuida",
			});
	});

	test("the person must be a courier of the order's unit and company", async () => {
		const elsewhere = await create.staff(own.company, "courier", { units: [await create.unit(own.company)] });
		const attendant = await create.staff(own.company, "attendant", { units: [own.unit] });
		for (const person of [elsewhere, attendant, other.courier])
			await expect(assignTo(person.id)).rejects.toMatchObject({ message: "COURIER_NOT_AVAILABLE" });
		expect(await find(own.order.id)).toBeNull();
	});

	test("an order of another company does not exist, except for the platform", async () => {
		await expect(assignTo(own.courier.id, other.order.id)).rejects.toMatchObject({
			message: "ORDER_NOT_FOUND",
		});
		const data = { courierId: other.courier.id, orderId: other.order.id };
		expect(await assign.execute(null, data)).toMatchObject({ companyId: other.company.id });
	});
});

describe("progress of a delivery", () => {
	const advance = async (
		status: Parameters<typeof update.execute>[3]["status"],
		extra: { failureReason?: string } = {},
	) => {
		const { id } = (await find(own.order.id))!;
		return update.execute(own.company.id, own.courier.id, id, { ...extra, status }, true);
	};

	test("leaving and delivering reach the order; accepting does not", async () => {
		await assignTo();
		expect(await boardUpdates(() => advance("aceita"))).toBe(0);
		expect(await orderStatus(own.order.id)).toBe("pronto");
		expect((await find(own.order.id))!.acceptedAt).toBeDate();

		expect(await boardUpdates(() => advance("a_caminho"))).toBe(1);
		expect(await orderStatus(own.order.id)).toBe("saiu_para_entrega");
		expect((await find(own.order.id))!.departedAt).toBeDate();

		expect(await boardUpdates(() => advance("entregue"))).toBe(1);
		expect(await orderStatus(own.order.id)).toBe("entregue");
		expect(await find(own.order.id)).toMatchObject({ deliveredAt: expect.any(Date), status: "entregue" });
	});

	test("refusing or failing leaves the order where it was", async () => {
		await assignTo();
		await advance("recusada");
		expect(await orderStatus(own.order.id)).toBe("pronto");
		await expect(advance("aceita")).rejects.toMatchObject({ message: "INVALID_TRANSITION" });

		await prisma.delivery.update({ data: { status: "a_caminho" }, where: { orderId: own.order.id } });
		await advance("falhou", { failureReason: "Cliente ausente" });
		expect(await orderStatus(own.order.id)).toBe("pronto");
	});

	test("failing needs a reason, and a new assignment clears it", async () => {
		await assignTo();
		await advance("aceita");
		await advance("a_caminho");
		await expect(advance("falhou")).rejects.toMatchObject({ message: "FAILURE_REASON_REQUIRED" });
		await expect(advance("falhou", { failureReason: "  " })).rejects.toMatchObject({
			message: "FAILURE_REASON_REQUIRED",
		});
		expect(await find(own.order.id)).toMatchObject({ failureReason: null, status: "a_caminho" });
		await advance("falhou", { failureReason: " Cliente ausente " });
		expect(await find(own.order.id)).toMatchObject({
			failureReason: "Cliente ausente",
			status: "falhou",
		});
		const second = await create.staff(own.company, "courier", { units: [own.unit] });
		expect(await assignTo(second.id)).toMatchObject({ failureReason: null, status: "atribuida" });
	});

	test("leaving and delivering notify the customer by their chosen channels", async () => {
		await prisma.unitWhatsAppConnection.create({
			data: {
				companyId: own.company.id,
				connectedPhone: "+5581900000000",
				sessionName: `unidade-${own.unit.id}`,
				unitId: own.unit.id,
			},
		});
		const emails: { reviewUrl?: string; status: string; to: string }[] = [];
		const notify = new UpdateDeliveryStatus(prisma, outbox, {
			send: async input => void emails.push(input),
		});
		await assignTo();
		const { id } = (await find(own.order.id))!;
		const move = (status: Parameters<typeof update.execute>[3]["status"]) =>
			notify.execute(own.company.id, own.courier.id, id, { status }, true);
		await move("aceita");
		expect(emails).toEqual([]);
		expect(await prisma.whatsAppNotification.count({ where: { orderId: own.order.id } })).toBe(0);

		await move("a_caminho");
		await move("entregue");
		expect(emails).toMatchObject([
			{ status: "saiu_para_entrega", to: own.customer.user.email },
			{
				reviewUrl: expect.stringContaining(`/${own.unit.slug}/rate?orderId=${own.order.id}`),
				status: "entregue",
				to: own.customer.user.email,
			},
		]);
		const sent = await prisma.whatsAppNotification.findMany({
			orderBy: { createdAt: "asc" },
			where: { orderId: own.order.id },
		});
		expect(sent).toMatchObject([
			{
				orderStatus: "saiu_para_entrega",
				recipient: own.customer.user.phoneNumber,
				sessionName: `unidade-${own.unit.id}`,
			},
			{
				orderStatus: "entregue",
				recipient: own.customer.user.phoneNumber,
				sessionName: `unidade-${own.unit.id}`,
			},
		]);
	});

	test("a switched-off channel receives nothing", async () => {
		await prisma.customer.update({
			data: { notificationEmail: false, notificationWhatsApp: false },
			where: { id: own.customer.id },
		});
		await prisma.unitWhatsAppConnection.create({
			data: {
				companyId: own.company.id,
				connectedPhone: "+5581900000000",
				sessionName: `unidade-${own.unit.id}`,
				unitId: own.unit.id,
			},
		});
		const emails: unknown[] = [];
		const notify = new UpdateDeliveryStatus(prisma, outbox, {
			send: async input => void emails.push(input),
		});
		await assignTo();
		const { id } = (await find(own.order.id))!;
		for (const status of ["aceita", "a_caminho"] as const)
			await notify.execute(own.company.id, own.courier.id, id, { status }, true);
		expect(emails).toEqual([]);
		expect(await prisma.whatsAppNotification.count({ where: { orderId: own.order.id } })).toBe(0);
	});

	test("steps cannot be skipped", async () => {
		await assignTo();
		await expect(advance("a_caminho")).rejects.toMatchObject({ message: "INVALID_TRANSITION" });
		await advance("aceita");
		await expect(advance("entregue")).rejects.toMatchObject({ message: "INVALID_TRANSITION" });
		expect(await find(own.order.id)).toMatchObject({ status: "aceita" });
	});

	test("a cancelled order does not come back because the courier moved on", async () => {
		await assignTo();
		await advance("aceita");
		await prisma.order.update({ data: { status: "cancelado" }, where: { id: own.order.id } });
		await expect(advance("a_caminho")).rejects.toMatchObject({ message: "INVALID_TRANSITION" });
		await prisma.delivery.update({ data: { status: "a_caminho" }, where: { orderId: own.order.id } });
		await expect(advance("entregue")).rejects.toMatchObject({ message: "INVALID_TRANSITION" });
		expect(await orderStatus(own.order.id)).toBe("cancelado");
		// The courier can still close the trip.
		expect(await advance("falhou", { failureReason: "Cliente cancelou" })).toMatchObject({
			status: "falhou",
		});
	});

	test("a courier only moves their own delivery; the panel moves any of its company", async () => {
		const second = await create.staff(own.company, "courier", { units: [own.unit] });
		const { id } = await assignTo();
		const status = "aceita" as const;
		await expect(update.execute(own.company.id, second.id, id, { status }, true)).rejects.toMatchObject({
			message: "FORBIDDEN_COURIER",
		});
		await expect(
			update.execute(other.company.id, own.courier.id, id, { status }, false),
		).rejects.toMatchObject({
			message: "DELIVERY_NOT_FOUND",
		});
		expect(await find(own.order.id)).toMatchObject({ status: "atribuida" });
		await update.execute(own.company.id, "manager", id, { status }, false);
		expect(await update.execute(null, "platform", id, { status: "recusada" }, false)).toMatchObject({
			status: "recusada",
		});
	});
});

describe("listing deliveries", () => {
	const list = new ListDeliveries(prisma);

	test("shows what the courier needs, most recent first", async () => {
		const withoutAddress = await own.newOrder("pronto", { addressId: null });
		await assignTo();
		await assignTo(own.courier.id, withoutAddress.id);
		await prisma.delivery.update({ data: { assignedAt: new Date(0) }, where: { orderId: own.order.id } });
		const [recent, oldest] = await list.execute(own.company.id, {});
		expect(recent).toMatchObject({ order: { address: null }, orderId: withoutAddress.id });
		expect(oldest).toMatchObject({
			courierName: "João",
			failureReason: null,
			order: {
				address: { addressLine: own.address.addressLine, neighborhood: own.address.neighborhood },
				customerName: own.customer.user.name,
				deliveryMethod: "delivery",
				items: [{ productName: own.product.title, quantity: 2 }],
				total: own.order.total,
			},
			status: "atribuida",
			unitName: own.unit.name,
		});
	});

	test("a courier sees only their own, even when asking for someone else's", async () => {
		const second = await create.staff(own.company, "courier", { units: [own.unit] });
		const another = await own.newOrder();
		await assignTo();
		await assignTo(second.id, another.id);
		const orders = async (...args: Parameters<typeof list.execute>) =>
			(await list.execute(...args)).map(row => row.orderId);

		expect(await orders(own.company.id, { courierId: second.id }, "courier", own.courier.id)).toEqual([
			own.order.id,
		]);
		expect(await orders(own.company.id, { courierId: second.id }, "manager", "any")).toEqual([another.id]);
		await update.execute(own.company.id, second.id, (await find(another.id))!.id, { status: "aceita" }, true);
		expect(await orders(own.company.id, { status: "aceita" })).toEqual([another.id]);
	});

	test("someone restricted to units reaches only their deliveries, and a courier always their own", async () => {
		const units = [(await create.unit(own.company)).id];
		await expect(
			assign.execute(own.company.id, { courierId: own.courier.id, orderId: own.order.id }, units),
		).rejects.toThrow("ORDER_NOT_FOUND");
		await assign.execute(own.company.id, { courierId: own.courier.id, orderId: own.order.id }, [own.unit.id]);
		const { id } = (await find(own.order.id))!;
		const accept = (isCourier: boolean) =>
			update.execute(own.company.id, own.courier.id, id, { status: "aceita" }, isCourier, units);
		await expect(accept(false)).rejects.toThrow("DELIVERY_NOT_FOUND");
		expect(await accept(true)).toMatchObject({ status: "aceita" });
		expect(await list.execute(own.company.id, {}, "manager", "any", units)).toEqual([]);
		expect(await list.execute(own.company.id, {}, "manager", "any", [own.unit.id])).toHaveLength(1);
		expect(await list.execute(own.company.id, {}, "courier", own.courier.id, units)).toHaveLength(1);
	});

	test("deliveries of another company appear only to the platform", async () => {
		await assignTo();
		expect(await list.execute(other.company.id, {})).toEqual([]);
		expect((await list.execute(null, {})).map(row => row.orderId)).toContain(own.order.id);
	});
});

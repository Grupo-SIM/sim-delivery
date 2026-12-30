import { describe, expect, it } from "bun:test";
import type { OrderStatusEmailSender } from "@/modules/orders/notifications/sendOrderStatusNotification";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { WhatsAppSender } from "@/shared/infra/whatsapp";
import { AssignDelivery } from "./AssignDelivery";
import { UpdateDeliveryStatus } from "./UpdateDeliveryStatus";

const baseOrder = {
	companyId: "cmp_1",
	deliveryMethod: "delivery",
	id: "ord_1",
	status: "pronto",
	unitId: "unit_1",
};
const baseDelivery = {
	companyId: "cmp_1",
	courierId: "courier_1",
	id: "del_1",
	orderId: "ord_1",
	status: "atribuida",
	unitId: "unit_1",
};

function makeAssignPrisma(opts: {
	courier?: { companyId: string; id: string; role: string } | null;
	staffUnit?: { userId: string; unitId: string } | null;
	existing?: typeof baseDelivery | null;
	order?: typeof baseOrder | null;
}) {
	const {
		courier = { companyId: "cmp_1", id: "courier_1", role: "courier" },
		staffUnit = { unitId: "unit_1", userId: "courier_1" },
		order = baseOrder,
		existing = null,
	} = opts;
	const created: object[] = [];
	const updated: object[] = [];

	const prisma = {
		delivery: {
			create: async ({ data }: { data: object }) => {
				const d = {
					assignedAt: new Date(),
					createdAt: new Date(),
					id: "del_1",
					status: "atribuida",
					updatedAt: new Date(),
					...data,
				};
				created.push(d);
				return d;
			},
			findUnique: async () => existing,
			update: async ({ data, where }: { data: object; where: { id: string } }) => {
				const delivery = { ...existing, ...data, id: where.id };
				updated.push(delivery);
				return delivery;
			},
		},
		order: {
			findFirst: async ({ where }: { where: { companyId: string; id: string } }) =>
				order?.companyId === where.companyId && order?.id === where.id ? order : null,
		},
		staffUnit: {
			findUnique: async () => staffUnit,
		},
		user: {
			findFirst: async () => courier,
		},
	} as unknown as PrismaInstance;

	return { created, prisma, updated };
}

describe("AssignDelivery", () => {
	it("creates delivery for a delivery order", async () => {
		const { created, prisma } = makeAssignPrisma({});
		await new AssignDelivery(prisma).execute("cmp_1", { courierId: "courier_1", orderId: "ord_1" });
		expect(created).toHaveLength(1);
		expect(created[0]).toMatchObject({ courierId: "courier_1", orderId: "ord_1" });
	});

	it("throws ORDER_NOT_FOUND for wrong companyId", async () => {
		const { prisma } = makeAssignPrisma({ order: null });
		await expect(
			new AssignDelivery(prisma).execute("cmp_1", { courierId: "courier_1", orderId: "ord_1" }),
		).rejects.toThrow("ORDER_NOT_FOUND");
	});

	it("throws ORDER_NOT_DELIVERY for pickup orders", async () => {
		const pickupOrder = { ...baseOrder, deliveryMethod: "pickup" };
		const { prisma } = makeAssignPrisma({ order: pickupOrder });
		await expect(
			new AssignDelivery(prisma).execute("cmp_1", { courierId: "courier_1", orderId: "ord_1" }),
		).rejects.toThrow("ORDER_NOT_DELIVERY");
	});

	it("throws INVALID_TRANSITION for a finished order", async () => {
		const { prisma } = makeAssignPrisma({ order: { ...baseOrder, status: "cancelado" } });
		await expect(
			new AssignDelivery(prisma).execute("cmp_1", { courierId: "courier_1", orderId: "ord_1" }),
		).rejects.toThrow("INVALID_TRANSITION");
	});

	it("throws COURIER_NOT_AVAILABLE when courier is outside order unit", async () => {
		const { prisma } = makeAssignPrisma({ staffUnit: null });
		await expect(
			new AssignDelivery(prisma).execute("cmp_1", { courierId: "courier_1", orderId: "ord_1" }),
		).rejects.toThrow("COURIER_NOT_AVAILABLE");
	});

	it("reassigns an existing delivery", async () => {
		const { prisma, updated } = makeAssignPrisma({ existing: baseDelivery });
		await new AssignDelivery(prisma).execute("cmp_1", { courierId: "courier_1", orderId: "ord_1" });
		expect(updated).toContainEqual(expect.objectContaining({ courierId: "courier_1", id: "del_1" }));
	});
});

const outbox: WhatsAppSender = { deliveryMode: "outbox", sendMessage: async () => {} };
const noopEmail: OrderStatusEmailSender = { send: async () => {} };

function baseNotificationOrder() {
	return {
		company: {
			loyaltyEnabled: false,
			name: "Loja",
			orderStatusEmailTemplates: {
				entregue: { title: "Chegou" },
				saiu_para_entrega: { title: "Saiu" },
			},
			orderStatusWhatsAppTemplates: {
				entregue: { message: "Chegou {{orderId}}" },
				saiu_para_entrega: { message: "Saiu {{orderId}}" },
			},
			whatsAppConnection: null as { connectedPhone: string | null; sessionName: string } | null,
		},
		buyerFeeTotalCents: 0,
		customer: {
			notificationEmail: true,
			notificationWhatsApp: true,
			phone: null as string | null,
			user: {
				email: "cliente@example.test",
				name: "Maria Silva",
				phoneNumber: "5581999999999",
			},
		},
		customerId: "cust_1",
		deliveryCode: "1234",
		deliveryMethod: "delivery",
		displayNumber: 42,
		id: "ord_1",
		status: "pronto",
		total: 2000,
		unit: {
			cashbackPercent: 0,
			loyaltyEnabled: false,
			loyaltyPointsRate: 0,
			name: "Centro",
			slug: "centro",
			whatsAppConnection: null as { connectedPhone: string | null; sessionName: string } | null,
		},
	};
}

type NotificationOrder = ReturnType<typeof baseNotificationOrder>;

function makeUpdateDeliveryPrisma(
	delivery: {
		id: string;
		companyId: string;
		courierId: string;
		orderId: string;
		status: string;
	},
	overrides: {
		company?: Partial<NotificationOrder["company"]>;
		customer?: Partial<NotificationOrder["customer"]>;
		unit?: Partial<NotificationOrder["unit"]>;
	} = {},
) {
	const stored: {
		id: string;
		companyId: string;
		courierId: string;
		orderId: string;
		status: string;
		acceptedAt: Date | null;
		departedAt: Date | null;
		deliveredAt: Date | null;
		failureReason: string | null;
	} = {
		...delivery,
		acceptedAt: null,
		deliveredAt: null,
		departedAt: null,
		failureReason: null,
	};
	const base = baseNotificationOrder();
	const order: NotificationOrder = {
		...base,
		company: { ...base.company, ...overrides.company },
		customer: { ...base.customer, ...overrides.customer },
		unit: { ...base.unit, ...overrides.unit },
	};
	const upserts: Record<string, unknown>[] = [];
	const tx = {
		delivery: {
			update: async ({ data }: { data: object }) => {
				Object.assign(stored, data);
				return { ...stored };
			},
		},
		order: {
			update: async ({ data }: { data: object }) => {
				Object.assign(order, data);
				return { ...order };
			},
		},
		whatsAppNotification: {
			upsert: async ({ create }: { create: Record<string, unknown> }) => {
				upserts.push(create);
				return create;
			},
		},
		cashbackLedger: {
			create: async () => ({}),
		},
		customer: {
			update: async () => ({}),
		},
		loyaltyLedger: {
			create: async () => ({}),
		},
	};
	const prisma = {
		$transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(tx),
		delivery: {
			findFirst: async ({ where }: { where: { companyId: string; id: string } }) =>
				stored.companyId === where.companyId && stored.id === where.id ? { ...stored, order } : null,
		},
	} as unknown as PrismaInstance;

	return { order, prisma, stored, tx, upserts };
}

const updater = (
	prisma: PrismaInstance,
	whatsApp: WhatsAppSender = outbox,
	emailSender: OrderStatusEmailSender = noopEmail,
) => new UpdateDeliveryStatus(prisma, whatsApp, emailSender);

describe("UpdateDeliveryStatus", () => {
	it("transitions atribuida → aceita", async () => {
		const { stored, prisma } = makeUpdateDeliveryPrisma({
			companyId: "cmp_1",
			courierId: "courier_1",
			id: "del_1",
			orderId: "ord_1",
			status: "atribuida",
		});
		await updater(prisma).execute("cmp_1", "courier_1", "del_1", { status: "aceita" }, true);
		expect(stored.status).toBe("aceita");
	});

	it("throws FORBIDDEN_COURIER when courier is not assigned", async () => {
		const { prisma } = makeUpdateDeliveryPrisma({
			companyId: "cmp_1",
			courierId: "courier_1",
			id: "del_1",
			orderId: "ord_1",
			status: "atribuida",
		});
		await expect(
			updater(prisma).execute("cmp_1", "courier_2", "del_1", { status: "aceita" }, true),
		).rejects.toThrow("FORBIDDEN_COURIER");
	});

	it("throws INVALID_TRANSITION for illegal jump", async () => {
		const { prisma } = makeUpdateDeliveryPrisma({
			companyId: "cmp_1",
			courierId: "courier_1",
			id: "del_1",
			orderId: "ord_1",
			status: "atribuida",
		});
		await expect(
			updater(prisma).execute("cmp_1", "courier_1", "del_1", { status: "entregue" }, true),
		).rejects.toThrow("INVALID_TRANSITION");
	});

	it("requires a reason to fail and stores it trimmed", async () => {
		const { stored, prisma } = makeUpdateDeliveryPrisma({
			companyId: "cmp_1",
			courierId: "courier_1",
			id: "del_1",
			orderId: "ord_1",
			status: "a_caminho",
		});
		const fail = (failureReason?: string) =>
			updater(prisma).execute("cmp_1", "courier_1", "del_1", { failureReason, status: "falhou" }, true);
		await expect(fail()).rejects.toThrow("FAILURE_REASON_REQUIRED");
		await expect(fail("   ")).rejects.toThrow("FAILURE_REASON_REQUIRED");
		expect(stored.status).toBe("a_caminho");
		await fail(" Cliente ausente ");
		expect(stored).toMatchObject({ failureReason: "Cliente ausente", status: "falhou" });
	});

	it("notifies by email and WhatsApp when leaving and delivering", async () => {
		const { order, prisma, upserts } = makeUpdateDeliveryPrisma(
			{
				companyId: "cmp_1",
				courierId: "courier_1",
				id: "del_1",
				orderId: "ord_1",
				status: "aceita",
			},
			{
				company: { whatsAppConnection: { connectedPhone: "+5581900000000", sessionName: "empresa" } },
				unit: { whatsAppConnection: { connectedPhone: "+5581900000000", sessionName: "unidade" } },
			},
		);
		const emails: { reviewUrl?: string; status: string; title: string; to: string }[] = [];
		const notify = updater(prisma, outbox, { send: async input => void emails.push(input) });
		await notify.execute("cmp_1", "courier_1", "del_1", { status: "a_caminho" }, true);
		expect(order.status).toBe("saiu_para_entrega");
		expect(emails).toMatchObject([
			{ status: "saiu_para_entrega", title: "Saiu", to: "cliente@example.test" },
		]);
		expect(upserts).toMatchObject([
			{
				message: "Saiu #42",
				orderStatus: "saiu_para_entrega",
				recipient: "5581999999999",
				sessionName: "unidade",
			},
		]);

		await notify.execute("cmp_1", "courier_1", "del_1", { status: "entregue" }, true);
		expect(order.status).toBe("entregue");
		expect(emails).toMatchObject([
			{ status: "saiu_para_entrega", title: "Saiu", to: "cliente@example.test" },
			{
				reviewUrl: expect.stringContaining("/centro/rate?orderId=ord_1"),
				status: "entregue",
				title: "Chegou",
				to: "cliente@example.test",
			},
		]);
		expect(upserts).toMatchObject([
			{ orderStatus: "saiu_para_entrega" },
			{ message: "Chegou #42", orderStatus: "entregue", sessionName: "unidade" },
		]);
	});

	it("does not notify channels the customer switched off", async () => {
		const { prisma, upserts } = makeUpdateDeliveryPrisma(
			{
				companyId: "cmp_1",
				courierId: "courier_1",
				id: "del_1",
				orderId: "ord_1",
				status: "aceita",
			},
			{
				customer: { notificationEmail: false, notificationWhatsApp: false },
				unit: { whatsAppConnection: { connectedPhone: "+5581900000000", sessionName: "unidade" } },
			},
		);
		const emails: unknown[] = [];
		const notify = updater(prisma, outbox, { send: async input => void emails.push(input) });
		await notify.execute("cmp_1", "courier_1", "del_1", { status: "a_caminho" }, true);
		expect(emails).toEqual([]);
		expect(upserts).toEqual([]);
	});

	it("allows staff to update any delivery regardless of courierId", async () => {
		const { stored, prisma } = makeUpdateDeliveryPrisma({
			companyId: "cmp_1",
			courierId: "courier_1",
			id: "del_1",
			orderId: "ord_1",
			status: "atribuida",
		});
		await updater(prisma).execute("cmp_1", "staff_999", "del_1", { status: "aceita" }, false);
		expect(stored.status).toBe("aceita");
	});
});

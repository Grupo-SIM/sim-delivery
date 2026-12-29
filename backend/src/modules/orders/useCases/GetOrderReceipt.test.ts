import { describe, expect, it } from "bun:test";
import { defaultReceiptTemplate } from "@/modules/receiptTemplates/defaultReceiptTemplate";
import type { PrismaInstance } from "@/shared/infra/sql";
import { GetOrderReceipt } from "./GetOrderReceipt";

const receiptOrder = {
	address: {
		addressLine: "Rua das Flores",
		city: "Fortaleza",
		complement: "Apto 201",
		neighborhood: "Centro",
		number: "123",
		reference: "Próximo à praça",
		state: "CE",
		zipCode: "60000-000",
	},
	buyerFeeTotalCents: 0,
	cashbackCentsRedeemed: 100,
	company: { name: "Empresa", receiptTemplate: null },
	companyId: "cmp_1",
	createdAt: new Date("2026-08-31T15:30:00.000Z"),
	customer: { cpf: "52998224725", phone: "85999999999", user: { name: "Ana", phoneNumber: null } },
	customerId: "cust_1",
	deliveryCode: "1234",
	deliveryFee: 500,
	deliveryMethod: "delivery",
	discountCents: 200,
	displayNumber: 42,
	estimatedStatusCompletionAt: new Date("2026-08-31T16:15:00.000Z"),
	feeSnapshots: [],
	id: "ord_1",
	items: [
		{
			feeSnapshots: [],
			id: "item_1",
			note: "Sem cebola",
			optionSnapshots: [
				{
					groupName: "Adicionais",
					optionName: "Bacon",
					priceDeltaCents: 300,
					quantity: 2,
				},
			],
			productName: "Hambúrguer",
			quantity: 2,
			total: 3600,
			unitPrice: 1800,
		},
	],
	loyaltyPointsRedeemed: 50,
	payment: { amount: 3750, method: "pix", refundedAmount: 0, status: "confirmed" },
	preparedBy: { id: "staff_1", name: "Carlos" },
	status: "em_preparo",
	subtotal: 3600,
	total: 3750,
	unit: { id: "unit_1", name: "Unidade Centro" },
};

function makePrisma(order: typeof receiptOrder | null = receiptOrder, previousOrderCount = 0) {
	let receivedWhere: Record<string, unknown> | undefined;
	const prisma = {
		order: {
			count: async () => previousOrderCount,
			findFirst: async ({ where }: { where: Record<string, unknown> }) => {
				receivedWhere = where;
				if (!order || where.id !== order.id) return null;
				if (where.companyId && where.companyId !== order.companyId) return null;
				return order;
			},
		},
	} as unknown as PrismaInstance;
	return { getWhere: () => receivedWhere, prisma };
}

describe("GetOrderReceipt", () => {
	it("returns a complete receipt without mutating the order", async () => {
		const { prisma } = makePrisma();
		const result = await new GetOrderReceipt(prisma).execute("cmp_1", "ord_1");
		const {
			company: _company,
			companyId: _companyId,
			customerId: _customerId,
			estimatedStatusCompletionAt,
			feeSnapshots: _feeSnapshots,
			...publicReceiptOrder
		} = receiptOrder;

		expect(result).toEqual({
			...publicReceiptOrder,
			companyName: "Empresa",
			customer: { cpf: "52998224725", name: "Ana", phone: "85999999999" },
			estimatedDeliveryAt: estimatedStatusCompletionAt,
			fees: [],
			isFirstOrder: true,
			items: [
				{
					displayTotal: 3600,
					displayUnitPrice: 1800,
					id: "item_1",
					note: "Sem cebola",
					options: [
						{
							groupName: "Adicionais",
							optionName: "Bacon",
							priceDeltaCents: 300,
							quantity: 2,
						},
					],
					productName: "Hambúrguer",
					quantity: 2,
					total: 3600,
					unitPrice: 1800,
				},
			],
			template: defaultReceiptTemplate,
		});
	});

	it("returns pickup receipt without an address", async () => {
		const pickup = {
			...receiptOrder,
			address: null,
			deliveryMethod: "pickup",
		} as unknown as typeof receiptOrder;
		const { prisma } = makePrisma(pickup);
		const result = await new GetOrderReceipt(prisma).execute("cmp_1", "ord_1");
		expect(result.address).toBeNull();
		expect(result.deliveryMethod).toBe("pickup");
	});

	it("marks customers with previous company orders as returning", async () => {
		const { prisma } = makePrisma(receiptOrder, 1);
		const result = await new GetOrderReceipt(prisma).execute("cmp_1", "ord_1");
		expect(result.isFirstOrder).toBe(false);
	});

	it("returns ORDER_NOT_FOUND for another tenant", async () => {
		const { prisma } = makePrisma();
		await expect(new GetOrderReceipt(prisma).execute("cmp_other", "ord_1")).rejects.toThrow(
			"ORDER_NOT_FOUND",
		);
	});

	it("scopes the access to the given units", async () => {
		const { getWhere, prisma } = makePrisma();
		await new GetOrderReceipt(prisma).execute("cmp_1", "ord_1", ["unit_1"]);
		expect(getWhere()).toMatchObject({
			companyId: "cmp_1",
			unitId: { in: ["unit_1"] },
		});
	});

	it("returns ORDER_NOT_FOUND when the unit scope finds no order", async () => {
		const { prisma } = makePrisma(null);
		await expect(new GetOrderReceipt(prisma).execute("cmp_1", "ord_1", ["unit_2"])).rejects.toThrow(
			"ORDER_NOT_FOUND",
		);
	});
});

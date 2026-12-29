import type { Api } from "./api";
import * as create from "./factories";
import { prisma } from "./factories";

type Company = Awaited<ReturnType<typeof create.company>>;

/** A unit selling one R$ 10,00 product, and the order the checkout would send for it (one item, for pickup). */
export async function openShop(
	company: Company,
	unitData: Parameters<typeof create.unit>[1] = {},
	unitProductData: { stock?: number } = {},
) {
	const unit = await create.unit(company, unitData);
	const product = await create.product(company, { units: [unit] });
	const unitProductId = product.unitProducts[0]!.id;
	await prisma.unitProduct.update({ data: unitProductData, where: { id: unitProductId } });
	return {
		body: (data: object = {}) => ({
			deliveryMethod: "pickup",
			idempotencyKey: crypto.randomUUID(),
			items: [{ quantity: 1, unitProductId }],
			slug: company.slug,
			unitSlug: unit.slug,
			...data,
		}),
		company,
		product,
		stock: async () => (await prisma.unitProduct.findUniqueOrThrow({ where: { id: unitProductId } })).stock,
		unit,
		unitProductId,
	};
}
export type Shop = Awaited<ReturnType<typeof openShop>>;

/** Signs in a customer with everything a payment asks for, and one address. */
export async function newBuyer(api: Api, data: Parameters<Api["asCustomer"]>[0] = {}) {
	const phone = `55819${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
	const caller = await api.asCustomer({ cpf: create.cpf(), phone, ...data });
	return { ...caller, address: await create.address(caller.customer) };
}
export type Buyer = Awaited<ReturnType<typeof newBuyer>>;

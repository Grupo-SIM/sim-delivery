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

/** Signs in a customer of the store with everything a payment asks for, and one address. */
export async function newBuyer(
	api: Api,
	data: Parameters<typeof create.customer>[1] = {},
	company: { id: string } = api.company,
) {
	const phone = `55819${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
	const customer = await create.customer(company, { cpf: create.cpf(), phone, ...data });
	const { user } = customer;
	return { ...(await api.signIn(user.email)), address: await create.address(customer), customer, user };
}
export type Buyer = Awaited<ReturnType<typeof newBuyer>>;

/** Places the order the checkout would send and returns it, still unpaid. */
export async function placeOrder({ call }: Pick<Buyer, "call">, shop: Shop, data: object = {}) {
	const { body, status } = await call("POST /orders", { body: shop.body(data) });
	if (status !== 200) throw new Error(`The order was refused: ${status} ${JSON.stringify(body)}`);
	return body as { companyId: string; id: string; total: number };
}

/** Asks for the PIX of the order. */
export async function askPix({ call }: Pick<Buyer, "call">, shop: Shop, { id: orderId }: { id: string }) {
	const { body, status } = await call("POST /payments/pix", {
		body: { orderId, slug: shop.company.slug },
	});
	if (status !== 200) throw new Error(`The PIX was refused: ${status} ${JSON.stringify(body)}`);
	return body as { amount: number; pixContent: string; pixQrcode: string; token: string };
}

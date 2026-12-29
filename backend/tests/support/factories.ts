import { randomUUID } from "node:crypto";
import type { Prisma } from "sql";
import { prisma } from "../../src/shared/infra/sql";
import type { Role } from "../../src/shared/permissions";

/**
 * Rows for integration tests. Every call creates its own, with unique identifiers, so scenarios of one file never
 * depend on each other. Defaults describe a store ready to sell; pass only what the rule under test changes.
 * Always create two companies and check that the other one is neither shown nor changed.
 */
export { prisma };

/** Password of every `staff` and `customer`. */
export const PASSWORD = "disposable-password";
let passwordHash: Promise<string> | undefined;

let sequence = 0;
const next = () => ++sequence;
const uniqueSlug = (name: string) => `${name}-${randomUUID().slice(0, 8)}`;

/** Valid, distinct CNPJ. */
export function cnpj(): string {
	let digits = `${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}${String(next()).padStart(4, "0")}`;
	for (const weights of ["543298765432", "6543298765432"]) {
		const sum = [...weights].reduce(
			(total, weight, index) => total + Number(weight) * Number(digits[index]),
			0,
		);
		digits += sum % 11 < 2 ? 0 : 11 - (sum % 11);
	}
	return digits;
}

/** Valid, distinct CPF. */
export function cpf(): string {
	let digits = String(Math.floor(Math.random() * 1e9)).padStart(9, "0");
	for (const start of [10, 11]) {
		const sum = [...digits].reduce((total, digit, index) => total + Number(digit) * (start - index), 0);
		digits += ((sum * 10) % 11) % 10;
	}
	return digits;
}

/** Complete theme: `/branding/` refuses a partial one. */
export const palette = (primary: string) => ({
	accent: primary,
	accentForeground: "#ffffff",
	background: "#ffffff",
	border: "#dddddd",
	card: "#ffffff",
	cardForeground: "#111111",
	destructive: "#cc0000",
	foreground: "#111111",
	input: "#dddddd",
	muted: "#eeeeee",
	mutedForeground: "#555555",
	popover: "#ffffff",
	popoverForeground: "#111111",
	primary,
	primaryForeground: "#ffffff",
	ring: primary,
	secondary: "#eeeeee",
	secondaryForeground: "#111111",
	success: "#008800",
	surfaceSunken: "#f5f5f5",
	warning: "#aa7700",
});

interface Id {
	id: string;
}

export function company(data: Partial<Prisma.CompanyUncheckedCreateInput> = {}) {
	const slug = uniqueSlug("empresa");
	return prisma.company.create({
		data: {
			cnpj: cnpj(),
			name: `Empresa ${slug}`,
			siteUrl: `https://${slug}.test`,
			slug,
			themeColors: { dark: palette("#7c3aed"), light: palette("#7c3aed") },
			...data,
		},
	});
}

/** Open, with every field a unit needs to sell by delivery and pickup. */
export function unit(company: Id, data: Partial<Prisma.UnitUncheckedCreateInput> = {}) {
	const slug = uniqueSlug("unidade");
	return prisma.unit.create({
		data: {
			addressLine: "Rua Um",
			city: "Recife",
			cnpj: cnpj(),
			companyId: company.id,
			deliveryMethods: ["delivery", "pickup"],
			imageUrl: "https://cdn.test/unit.png",
			isOpenManual: true,
			name: `Unidade ${slug}`,
			neighborhood: "Centro",
			number: "1",
			phone: "+5581900000000",
			prepTimeMaxMinutes: 20,
			prepTimeMinMinutes: 10,
			slug,
			state: "PE",
			whatsApp: "+5581900000000",
			zipCode: "50000000",
			...data,
		},
	});
}

/** Costs R$ 10,00 and is on sale in the given units (`unitProducts`, in the same order). */
export async function product(
	company: Id,
	{ units = [], ...data }: Partial<Prisma.ProductUncheckedCreateInput> & { units?: Id[] } = {},
) {
	const slug = uniqueSlug("produto");
	const created = await prisma.product.create({
		data: { basePriceCents: 1000, companyId: company.id, slug, title: `Produto ${slug}`, ...data },
	});
	const unitProducts = await Promise.all(
		units.map(each => prisma.unitProduct.create({ data: { productId: created.id, unitId: each.id } })),
	);
	return { ...created, unitProducts };
}

/** 10% off any order of the company, without limits. */
export function coupon(company: Id, data: Partial<Prisma.CouponUncheckedCreateInput> = {}) {
	return prisma.coupon.create({
		data: {
			code: `CUPOM${randomUUID().slice(0, 8).toUpperCase()}`,
			companyId: company.id,
			type: "percent",
			value: 10,
			...data,
		},
	});
}

async function user(data: Omit<Partial<Prisma.UserUncheckedCreateInput>, "accounts">) {
	const id = randomUUID();
	passwordHash ??= Bun.password.hash(PASSWORD, { algorithm: "argon2id", memoryCost: 1024, timeCost: 1 });
	return prisma.user.create({
		data: {
			email: `${id}@example.test`,
			emailVerified: true,
			id,
			name: "Maria Silva",
			...data,
			accounts: {
				create: {
					accountId: data.id ?? id,
					id: randomUUID(),
					password: await passwordHash,
					providerId: "credential",
				},
			},
		},
	});
}

/** `user` overrides the account behind the customer. */
export async function customer(
	company: Id,
	{
		user: account = {},
		...data
	}: Partial<Prisma.CustomerUncheckedCreateInput> & { user?: Parameters<typeof user>[0] } = {},
) {
	const phoneNumber = `55819${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
	const owner = data.userId
		? { id: data.userId }
		: await user({ phoneNumber, phoneNumberVerified: true, ...account });
	return prisma.customer.create({
		data: { companyId: company.id, userId: owner.id, ...data },
		include: { user: true },
	});
}

export function address(customer: Id, data: Partial<Prisma.AddressUncheckedCreateInput> = {}) {
	return prisma.address.create({
		data: {
			addressLine: "Rua Dois",
			city: "Recife",
			customerId: customer.id,
			isDefault: true,
			neighborhood: "Boa Vista",
			number: "20",
			state: "PE",
			zipCode: "50050000",
			...data,
		},
	});
}

type SoldProduct = Id & { basePriceCents: number; title: string; unitProducts?: Id[] };

/** Awaiting payment for pickup, unless told otherwise. `items` sets the lines and, by default, subtotal and total. */
export function order(
	{ customer, unit }: { customer: Id & { companyId: string }; unit: Id },
	{
		items = [],
		...data
	}: Partial<Prisma.OrderUncheckedCreateInput> & {
		items?: { product: SoldProduct; quantity?: number }[];
	} = {},
) {
	const lines = items.map(({ product, quantity = 1 }) => ({
		productId: product.id,
		productName: product.title,
		quantity,
		total: product.basePriceCents * quantity,
		unitPrice: product.basePriceCents,
		unitProductId: product.unitProducts?.[0]?.id ?? null,
	}));
	const subtotal = data.subtotal ?? (lines.length ? lines.reduce((sum, line) => sum + line.total, 0) : 2500);
	return prisma.order.create({
		data: {
			companyId: customer.companyId,
			customerId: customer.id,
			deliveryCode: "1234",
			deliveryMethod: "pickup",
			items: { create: lines },
			subtotal,
			total:
				subtotal +
				(data.deliveryFee ?? 0) +
				(data.buyerFeeTotalCents ?? 0) -
				(data.discountCents ?? 0) -
				(data.cashbackCentsRedeemed ?? 0) -
				(data.loyaltyPointsRedeemed ?? 0),
			unitId: unit.id,
			...data,
		},
		include: { items: true },
	});
}

/** Pending PIX of the whole order. `status: "confirmed"` also fills `confirmedAt`. */
export function payment(
	order: Id & { total: number },
	data: Partial<Prisma.PaymentUncheckedCreateInput> = {},
) {
	return prisma.payment.create({
		data: {
			amount: order.total,
			confirmedAt: data.status === "confirmed" ? new Date() : null,
			orderId: order.id,
			...data,
		},
	});
}

/** Panel account. `units` are the assigned ones; a `superAdmin` belongs to no company (pass `null`). */
export function staff(
	company: Id | null,
	role: Exclude<Role, "customer">,
	{ units = [], ...data }: Parameters<typeof user>[0] & { units?: Id[] } = {},
) {
	return user({
		companyId: company?.id ?? null,
		role,
		staffUnits: { create: units.map(each => ({ unitId: each.id })) },
		...data,
	});
}

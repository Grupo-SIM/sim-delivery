import type { PostCustomersMeAddresses200 } from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import { type Context, defineDomain, findOr404, newId, refuse, removeById, type Wire } from "../domain";
import auth from "./auth";

export type Address = Wire<PostCustomersMeAddresses200["addresses"][number]>;

export function makeAddress(changes: Partial<Address> = {}): Address {
	return {
		addressLine: "Rua Um",
		city: "Recife",
		complement: null,
		createdAt,
		customerId: "customer",
		deletedAt: null,
		id: "address",
		isDefault: true,
		label: null,
		latitude: null,
		longitude: null,
		neighborhood: "Centro",
		number: "100",
		reference: null,
		state: "PE",
		updatedAt: createdAt,
		zipCode: "50000000",
		...changes,
	};
}

type Customer = Wire<PostCustomersMeAddresses200>;

const makeCustomer = (changes: Partial<Customer> = {}): Customer => ({
	addresses: [],
	companyId: "company",
	cpf: null,
	createdAt,
	domId: null,
	id: "customer",
	notificationEmail: true,
	notificationWhatsApp: true,
	phone: null,
	updatedAt: createdAt,
	userId: "user",
	...changes,
});

/** The signed-in customer; as in the API, the first change registers it in the company. */
function currentCustomer(state: { customer: Customer | null }, context: Context) {
	if (!context.state(auth).signedIn) throw refuse(401, "UNAUTHORIZED");
	state.customer ??= makeCustomer({ companyId: context.scenario.company.slug });
	return state.customer;
}

/** The default address comes first. */
function makeDefault(customer: Customer, address: Address | undefined) {
	for (const each of customer.addresses) each.isDefault = each === address;
	customer.addresses.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
}

/**
 * The signed-in customer; null before the first registration in this company. `GET /customers/me` has no schema in the
 * contract: this shape is its reference.
 */
const customers = defineDomain(
	"customers",
	({ scenario: { company } }) => ({
		customer: makeCustomer({
			addresses: [makeAddress({ addressLine: company.address })],
			companyId: company.slug,
			cpf: "52998224725",
			phone: "5581911111111",
		}) as Customer | null,
	}),
	{
		"DELETE /customers/me/addresses/{addressId}": ({ params }, state, context) => {
			const customer = currentCustomer(state, context);
			const address = findOr404(customer.addresses, params.addressId!, "ADDRESS_NOT_FOUND");
			removeById(customer.addresses, address.id);
			// The newest one replaces a removed default.
			if (address.isDefault) makeDefault(customer, customer.addresses.at(-1));
			return { ok: true };
		},
		"GET /customers/me": (_, { customer }, context) =>
			context.state(auth).signedIn ? customer : refuse(401, "UNAUTHORIZED"),
		"PATCH /customers/me": ({ body: { cpf, phone } }, state, context) =>
			Object.assign(currentCustomer(state, context), { cpf, phone }),
		"PATCH /customers/me/addresses/{addressId}": ({ body, params }, state, context) => {
			const customer = currentCustomer(state, context);
			const address = findOr404(customer.addresses, params.addressId!, "ADDRESS_NOT_FOUND");
			Object.assign(address, body);
			if (body.isDefault) makeDefault(customer, address);
			return customer;
		},
		"PATCH /customers/me/notification-preferences": ({ body }, state, context) =>
			Object.assign(currentCustomer(state, context), {
				notificationEmail: body.email,
				notificationWhatsApp: body.whatsApp,
			}),
		"POST /customers/me/addresses": ({ body: { slug: _, ...body } }, state, context) => {
			const customer = currentCustomer(state, context);
			const address = makeAddress({ ...body, id: newId("address") });
			customer.addresses.push(address);
			makeDefault(customer, address);
			return customer;
		},
	},
);
export default customers;

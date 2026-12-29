import type { PostCustomersMeAddresses200 } from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import { defineDomain, refuse, type Wire } from "../domain";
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

/** The signed-in customer. `GET /customers/me` has no schema in the contract: this shape is its reference. */
const customers = defineDomain(
	"customers",
	({ scenario: { company } }) => ({
		customer: {
			addresses: [makeAddress({ addressLine: company.address })],
			companyId: company.slug,
			cpf: "52998224725" as string | null,
			createdAt,
			domId: null,
			id: "customer",
			notificationEmail: true,
			notificationWhatsApp: true,
			phone: "5581911111111" as string | null,
			updatedAt: createdAt,
			userId: "user",
		},
	}),
	{
		"GET /customers/me": (_, { customer }, context) =>
			context.state(auth).signedIn ? customer : refuse(401, "UNAUTHORIZED"),
	},
);
export default customers;

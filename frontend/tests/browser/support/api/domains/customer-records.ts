import type { GetCustomers200 } from "@/lib/api/generated/api";
import { type Company, createdAt } from "../../company";
import { defineDomain, findOr404, type Wire } from "../domain";
import { makeAddress } from "./customers";

export type CustomerRecord = Wire<GetCustomers200["items"][number]>;

export function makeCustomerRecord(company: Company, changes: Partial<CustomerRecord> = {}): CustomerRecord {
	return {
		averageTicket: 2500,
		cashbackBalance: 300,
		companyId: company.slug,
		cpf: "52998224725",
		createdAt,
		domId: null,
		email: "maria@cliente.test",
		id: "customer",
		lastOrderAt: createdAt,
		name: "Maria Silva",
		notificationEmail: true,
		notificationWhatsApp: true,
		orderCount: 2,
		phone: "5581911111111",
		totalSpent: 5000,
		updatedAt: createdAt,
		userId: "customer-user",
		...changes,
	};
}

/** Customers as the panel reads them; the signed-in customer is in `customers`. */
const customerRecords = defineDomain(
	"customer-records",
	({ scenario: { company } }) => ({ customers: [makeCustomerRecord(company)] }),
	{
		"GET /customers": ({ query }, state) => {
			const search = query.get("search")?.toLowerCase() ?? "";
			const items = state.customers.filter(customer =>
				[customer.name, customer.email, customer.cpf, customer.phone].some(text =>
					text?.toLowerCase().includes(search),
				),
			);
			return { items, page: 1, pageSize: 50, total: items.length };
		},
		"GET /customers/{customerId}": ({ params }, state) => ({
			...findOr404(state.customers, params.customerId!, "CUSTOMER_NOT_FOUND"),
			addresses: [makeAddress({ customerId: params.customerId! })],
		}),
	},
);
export default customerRecords;

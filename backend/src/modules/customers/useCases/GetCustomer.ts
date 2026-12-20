import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { scopedCustomerOrderFilter } from "@/modules/orders/customer-order-filter";
import type { CustomerAdminReturn } from "../dtos";
import { CustomerErrors } from "../errors";

export class GetCustomer {
	constructor(private readonly prisma: PrismaInstance) {}

	/** `unitIds` hides customers without orders at those units and counts only those orders. */
	async execute(companyId: string | null, customerId: string, unitIds?: string[]): Promise<CustomerAdminReturn> {
		const orderFilter = scopedCustomerOrderFilter(unitIds);
		const customer = await this.prisma.customer.findFirst({
			include: {
				addresses: { orderBy: { isDefault: "desc" }, where: { deletedAt: null } },
				cashbackLedger: { select: { amount: true } },
				orders: {
					orderBy: { createdAt: "desc" },
					select: { createdAt: true, total: true },
					where: orderFilter,
				},
				user: { select: { email: true, name: true } },
			},
			where: {
				...(companyId ? { companyId } : {}),
				...(unitIds ? { orders: { some: orderFilter } } : {}),
				id: customerId,
			},
		});

		if (!customer) throw new DomainError(CustomerErrors.CUSTOMER_NOT_FOUND);

		const totalSpent = customer.orders.reduce((sum, order) => sum + order.total, 0);
		const orderCount = customer.orders.length;
		return {
			...customer,
			averageTicket: orderCount === 0 ? 0 : Math.round(totalSpent / orderCount),
			cashbackBalance: customer.cashbackLedger.reduce((sum, entry) => sum + entry.amount, 0),
			email: customer.user.email,
			lastOrderAt: customer.orders[0]?.createdAt ?? null,
			name: customer.user.name ?? "",
			orderCount,
			totalSpent,
		};
	}
}

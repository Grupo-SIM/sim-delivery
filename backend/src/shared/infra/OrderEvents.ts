type OrderListener = (unitId: string) => void;

interface Subscription {
	listener: OrderListener;
	/** Undefined hears of the whole company. */
	unitIds: ReadonlySet<string> | undefined;
}

/**
 * Delivers order-board invalidation signals to SSE connections in this process.
 * Orders in the database remain the source of truth, so clients always refetch.
 */
class OrderEvents {
	private readonly subscriptionsByCompanyId = new Map<string, Set<Subscription>>();

	publish(companyId: string, unitId: string) {
		for (const { listener, unitIds } of this.subscriptionsByCompanyId.get(companyId) ?? [])
			if (!unitIds || unitIds.has(unitId)) listener(unitId);
	}

	publishCompany(companyId: string) {
		for (const { listener } of this.subscriptionsByCompanyId.get(companyId) ?? []) listener("");
	}

	/** `unitIds` limits what is heard to those units; without it, every unit of the company. */
	subscribe(companyId: string, unitIds: string[] | undefined, listener: OrderListener) {
		const subscriptions = this.subscriptionsByCompanyId.get(companyId) ?? new Set<Subscription>();
		const subscription = { listener, unitIds: unitIds && new Set(unitIds) };
		subscriptions.add(subscription);
		this.subscriptionsByCompanyId.set(companyId, subscriptions);

		return () => {
			// Ending twice must not drop whoever subscribed in between.
			if (!subscriptions.delete(subscription) || subscriptions.size > 0) return;
			this.subscriptionsByCompanyId.delete(companyId);
		};
	}
}

export const orderEvents = new OrderEvents();

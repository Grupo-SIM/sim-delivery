import { useQuery } from "@tanstack/react-query";
import fetch from "./client-api";

export interface CustomerOrderTracking {
	cancelReason: string | null;
	createdAt: string;
	deliveryCode: string;
	deliveryMethod: "delivery" | "pickup";
	displayNumber: number;
	estimatedDeliveryFromAt: string | null;
	estimatedDeliveryToAt: string | null;
	estimatedStatusCompletionAt: string | null;
	id: string;
	hasOrderReview: boolean;
	items: {
		id: string;
		imageUrl: string | null;
		note: string | null;
		productId: string;
		productName: string;
		quantity: number;
	}[];
	problemReason: string | null;
	reviewedProductIds: string[];
	status: string;
	statusEvents: {
		createdAt: string;
		id: string;
		status: string;
	}[];
	total: number;
	unitName: string;
	unitSlug: string;
}

function getCustomerOrderQueryKey(orderId: string, slug: string) {
	return ["customer-order", orderId, slug] as const;
}

export async function getCustomerOrder(orderId: string, slug: string): Promise<CustomerOrderTracking> {
	const response = await fetch<CustomerOrderTracking>({
		method: "GET",
		params: { slug },
		url: `/orders/${orderId}/track`,
	});
	return response.data;
}

export function useGetCustomerOrder(orderId: string, slug: string) {
	return useQuery({
		enabled: !!orderId && !!slug,
		queryFn: () => getCustomerOrder(orderId, slug),
		queryKey: getCustomerOrderQueryKey(orderId, slug),
		refetchInterval: 5_000,
	});
}

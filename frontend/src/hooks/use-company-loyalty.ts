import { useGetBranding } from "@/lib/api";
import { slug } from "@/lib/variant";

/** Whether the company allows cashback and loyalty points. Off until the company opts in. */
export function useCompanyLoyaltyEnabled() {
	const { data } = useGetBranding({ slug }, { query: { staleTime: 5 * 60 * 1000 } });

	return data?.loyaltyEnabled ?? false;
}

import type { GetPaymentsCards200 } from "@/lib/api/generated/api";
import { defineDomain } from "../domain";

const payments = defineDomain("payments", () => ({ cards: [] as GetPaymentsCards200 }), {
	"GET /payments/cards": (_, state) => state.cards,
});
export default payments;

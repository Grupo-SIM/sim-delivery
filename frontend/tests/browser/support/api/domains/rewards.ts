import { defineDomain } from "../domain";

/** Cashback and points of the signed-in customer. */
const rewards = defineDomain("rewards", () => ({ cashbackCents: 0, points: 0 }), {
	"GET /cashback/me": (_, state) => ({ balanceCents: state.cashbackCents }),
	"GET /loyalty/me": (_, state) => ({ balancePoints: state.points }),
});
export default rewards;

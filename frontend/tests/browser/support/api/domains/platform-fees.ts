import { defineDomain } from "../domain";

const platformFees = defineDomain("platform-fees", () => ({ underCoveredCompanies: [] as string[] }), {
	"GET /platform-fees/under-covered-companies": (_, state) => state.underCoveredCompanies,
});
export default platformFees;

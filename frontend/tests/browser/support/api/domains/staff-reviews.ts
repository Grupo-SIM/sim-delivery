import type { GetProductReviews200, GetReviews200 } from "@/lib/api/generated/api";
import { type Company, createdAt, unitId } from "../../company";
import { type Context, defineDomain, type Wire } from "../domain";

export type UnitReview = Wire<GetReviews200[number]>;
export type ProductReview = Wire<GetProductReviews200[number]>;

/** A review and the unit of its order, which the API filters by but does not answer. */
interface Stored<Review> {
	review: Review;
	unitId: string;
}

export const makeUnitReview = (company: Company, changes: Partial<UnitReview> = {}): UnitReview => ({
	comment: "Chegou quentinho",
	companyId: company.slug,
	createdAt,
	customerId: "customer",
	customerName: "Maria Silva",
	id: "review",
	orderId: "order",
	rating: 5,
	updatedAt: createdAt,
	...changes,
});

export const makeProductReview = (company: Company, changes: Partial<ProductReview> = {}): ProductReview => ({
	...makeUnitReview(company, { comment: "Massa fofinha", id: "product-review" }),
	productId: "product",
	productTitle: company.product,
	...changes,
});

const ofUnit = <Review>(reviews: Stored<Review>[], unit: string | null) =>
	reviews.filter(each => !unit || each.unitId === unit).map(each => each.review);

const seed = ({ scenario: { company } }: Context) => ({
	products: [{ review: makeProductReview(company), unitId: unitId(company) }] as Stored<ProductReview>[],
	units: [{ review: makeUnitReview(company), unitId: unitId(company) }] as Stored<UnitReview>[],
});

/** Reviews as the panel reads them. */
const staffReviews = defineDomain("staff-reviews", seed, {
	"GET /product-reviews": ({ query }, state) => ofUnit(state.products, query.get("unitId")),
	"GET /reviews": ({ query }, state) => ofUnit(state.units, query.get("unitId")),
});
export default staffReviews;

import Elysia, { t } from "elysia";
import { UserErrors } from "@/modules/users/errors";
import { CompanyScopeGuard } from "@/modules/users/guards";
import { DomainError } from "@/shared/errors";
import { auth } from "@/shared/infra/betterAuth";
import { GlobalPlugin } from "@/shared/infra/elysia/global";
import {
	CouponListReturn,
	CouponReturn,
	CreateCouponBody,
	UpdateCouponBody,
	ValidateCouponBody,
	ValidateCouponReturn,
} from "../../dtos";
import { CreateCoupon, DeleteCoupon, ListCoupons, UpdateCoupon, ValidateCoupon } from "../../useCases";

const companyWideRole = (scope: { role: string }) => ["owner", "superAdmin"].includes(scope.role);

export const CouponsController = new Elysia({ detail: { tags: ["Coupons"] } })
	.use([GlobalPlugin])
	.group("/public/coupons", app =>
		app
			.decorate(({ prisma, ...injected }) => ({
				...injected,
				prisma,
				validateCoupon: new ValidateCoupon(prisma),
			}))
			.post(
				"/validate",
				async ({ body, prisma, request, validateCoupon }) => {
					const session = await auth.api.getSession({ headers: request.headers }).catch(() => null);
					let customerId: string | undefined;
					if (session) {
						const company = await prisma.company.findUnique({
							select: { id: true },
							where: { slug: body.slug },
						});
						if (company) {
							customerId = (
								await prisma.customer.findUnique({
									select: { id: true },
									where: { companyId_userId: { companyId: company.id, userId: session.user.id } },
								})
							)?.id;
						}
					}
					return validateCoupon.execute({ ...body, customerId });
				},
				{ body: ValidateCouponBody, response: ValidateCouponReturn },
			),
	)
	.group("/coupons", app =>
		app
			.decorate(({ prisma, ...injected }) => ({
				...injected,
				createCoupon: new CreateCoupon(prisma),
				deleteCoupon: new DeleteCoupon(prisma),
				listCoupons: new ListCoupons(prisma),
				prisma,
				updateCoupon: new UpdateCoupon(prisma),
			}))
			.get(
				"/",
				async ({ listCoupons, query, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "coupons", "read");

					return listCoupons.execute(scope.companyId, CompanyScopeGuard.scopedUnitIds(scope, query.unitId));
				},
				{ query: t.Object({ unitId: t.Optional(t.String()) }), response: CouponListReturn },
			)
			.post(
				"/",
				async ({ body, createCoupon, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "coupons", "create");
					if (!body.unitId) {
						if (!companyWideRole(scope)) throw new DomainError(UserErrors.FORBIDDEN);
					} else CompanyScopeGuard.authorizeUnit(scope, body.unitId);

					return createCoupon.execute(scope.companyId, body);
				},
				{ body: CreateCouponBody, response: CouponReturn },
			)
			.patch(
				"/:couponId",
				async ({ body, params, request, updateCoupon }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "coupons", "update");
					if (body.unitId === null) {
						if (!companyWideRole(scope)) throw new DomainError(UserErrors.FORBIDDEN);
					} else if (body.unitId) CompanyScopeGuard.authorizeUnit(scope, body.unitId);

					return updateCoupon.execute(
						scope.companyId,
						params.couponId,
						body,
						CompanyScopeGuard.permittedUnitIds(scope),
					);
				},
				{ body: UpdateCouponBody, response: CouponReturn },
			)
			.delete(
				"/:couponId",
				async ({ deleteCoupon, params, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "coupons", "delete");

					await deleteCoupon.execute(
						scope.companyId,
						params.couponId,
						CompanyScopeGuard.permittedUnitIds(scope),
					);

					return { ok: true };
				},
				{ response: t.Object({ ok: t.Boolean() }) },
			),
	);

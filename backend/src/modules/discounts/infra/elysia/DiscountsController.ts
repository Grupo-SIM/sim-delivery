import Elysia, { t } from "elysia";
import { UserErrors } from "@/modules/users/errors";
import { CompanyScopeGuard } from "@/modules/users/guards";
import { DomainError } from "@/shared/errors";
import { GlobalPlugin } from "@/shared/infra/elysia/global";
import { CreateDiscountBody, DiscountListReturn, DiscountReturn, UpdateDiscountBody } from "../../dtos";
import { CreateDiscount, DeleteDiscount, ListDiscounts, UpdateDiscount } from "../../useCases";

const companyWideRole = (scope: { role: string }) => ["owner", "superAdmin"].includes(scope.role);

export const DiscountsController = new Elysia({ detail: { tags: ["Discounts"] } })
	.use([GlobalPlugin])
	.group("/discounts", app =>
		app
			.decorate(({ prisma, ...injected }) => ({
				...injected,
				createDiscount: new CreateDiscount(prisma),
				deleteDiscount: new DeleteDiscount(prisma),
				listDiscounts: new ListDiscounts(prisma),
				prisma,
				updateDiscount: new UpdateDiscount(prisma),
			}))
			.get(
				"/",
				async ({ listDiscounts, query, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "menu", "read");

					return listDiscounts.execute(scope.companyId, CompanyScopeGuard.scopedUnitIds(scope, query.unitId));
				},
				{ query: t.Object({ unitId: t.Optional(t.String()) }), response: DiscountListReturn },
			)
			.post(
				"/",
				async ({ body, createDiscount, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "menu", "create");
					if (!body.unitIds?.length && !companyWideRole(scope)) throw new DomainError(UserErrors.FORBIDDEN);
					CompanyScopeGuard.authorizeUnits(scope, body.unitIds ?? []);

					return createDiscount.execute(scope.companyId, body);
				},
				{ body: CreateDiscountBody, response: DiscountReturn },
			)
			.patch(
				"/:discountId",
				async ({ body, params, request, updateDiscount }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "menu", "update");
					if (body.unitIds !== undefined) CompanyScopeGuard.authorizeUnits(scope, body.unitIds);
					if (body.unitIds?.length === 0 && !companyWideRole(scope))
						throw new DomainError(UserErrors.FORBIDDEN);

					return updateDiscount.execute(
						scope.companyId,
						params.discountId,
						body,
						CompanyScopeGuard.permittedUnitIds(scope),
					);
				},
				{ body: UpdateDiscountBody, response: DiscountReturn },
			)
			.delete(
				"/:discountId",
				async ({ deleteDiscount, params, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "menu", "delete");

					await deleteDiscount.execute(
						scope.companyId,
						params.discountId,
						CompanyScopeGuard.permittedUnitIds(scope),
					);

					return { ok: true };
				},
				{ response: t.Object({ ok: t.Boolean() }) },
			),
	);

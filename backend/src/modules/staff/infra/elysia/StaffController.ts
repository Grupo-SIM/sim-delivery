import Elysia, { t } from "elysia";
import { CompanyScopeGuard } from "@/modules/users/guards";
import { auth } from "@/shared/infra/betterAuth";
import { GlobalPlugin } from "@/shared/infra/elysia/global";
import {
	InviteStaffBody,
	ListStaffQuery,
	StaffListReturn,
	StaffReturn,
	UpdateStaffRoleBody,
	UpdateStaffUnitsBody,
} from "../../dtos";
import {
	InviteStaff,
	ListCouriers,
	ListStaff,
	RemoveStaff,
	UpdateStaffRole,
	UpdateStaffUnits,
} from "../../useCases";

const unitScoped = (scope: { role: string }) => scope.role === "manager" || scope.role === "unitOwner";

export const StaffController = new Elysia({
	detail: {
		tags: ["Staff"],
	},
})
	.use([GlobalPlugin])
	.group("/staff", app =>
		app
			.decorate(({ prisma, ...injected }) => ({
				...injected,
				inviteStaff: new InviteStaff(
					prisma,
					input => auth.api.signUpEmail(input),
					input => auth.api.requestPasswordReset(input),
				),
				listCouriers: new ListCouriers(prisma),
				listStaff: new ListStaff(prisma),
				prisma,
				removeStaff: new RemoveStaff(prisma),
				updateStaffRole: new UpdateStaffRole(prisma),
				updateStaffUnits: new UpdateStaffUnits(prisma),
			}))
			.get(
				"/",
				async ({ listStaff, query, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "staff", "read");

					return listStaff.execute(
						scope.companyId,
						scope.role === "attendant" ? ["kitchen", "courier"] : scope.role === "kitchen" ? ["kitchen"] : undefined,
						CompanyScopeGuard.scopedUnitIds(scope, query.unitId),
					);
				},
				{
					query: ListStaffQuery,
					response: StaffListReturn,
				},
			)
			.get(
				"/couriers",
				async ({ listCouriers, query, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "deliveries", "assign");

					return listCouriers.execute(scope.companyId, CompanyScopeGuard.scopedUnitIds(scope, query.unitId));
				},
				{ query: ListStaffQuery, response: StaffListReturn },
			)
			.post(
				"/",
				async ({ body, inviteStaff, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "staff", "invite");
					if (body.role === "owner" || body.role === "unitOwner") CompanyScopeGuard.authorize(scope, "staff", "inviteOwner");
					CompanyScopeGuard.authorizeUnits(scope, body.unitIds ?? []);

					const { password, ...invite } = body;

					return inviteStaff.execute(
						{ ...invite, companyId: scope.companyId, unitIds: body.unitIds ?? [] },
						{ password: password || undefined },
					);
				},
				{
					body: InviteStaffBody,
					response: StaffReturn,
				},
			)
			.put(
				"/:staffId/units",
				async ({ body, params, request, updateStaffUnits }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					const action = scope.role === "attendant" ? "assignOperational" : "setRole";
					CompanyScopeGuard.authorize(scope, "staff", action);
					CompanyScopeGuard.authorizeUnits(scope, body.unitIds);

					return updateStaffUnits.execute({
						...body,
						companyId: scope.companyId,
						staffId: params.staffId,
					}, scope.role === "attendant" ? ["kitchen", "courier"] : undefined, unitScoped(scope) ? scope.unitIds : undefined);
				},
				{
					body: UpdateStaffUnitsBody,
					response: StaffReturn,
				},
			)
			.patch(
				"/:staffId",
				async ({ body, params, request, updateStaffRole }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "staff", "setRole");

					return updateStaffRole.execute(
						{ ...body, companyId: scope.companyId, staffId: params.staffId },
						unitScoped(scope) ? scope.unitIds : undefined,
					);
				},
				{
					body: UpdateStaffRoleBody,
					response: StaffReturn,
				},
			)
			.delete(
				"/:staffId",
				async ({ params, removeStaff, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "staff", "remove");

					await removeStaff.execute(scope.companyId, params.staffId, scope.role === "superAdmin", unitScoped(scope) ? scope.unitIds : undefined);

					return { ok: true };
				},
				{
					response: t.Object({ ok: t.Boolean() }),
				},
			),
	);

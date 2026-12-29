import type { GetStaff200 } from "@/lib/api/generated/api";
import { createdAt, unitId } from "../../company";
import { type Context, defineDomain, findOr404, newId, refuse, removeById, type Wire } from "../domain";

export type StaffMember = Wire<GetStaff200[number]>;

export function makeStaff(changes: Partial<StaffMember> = {}): StaffMember {
	return {
		createdAt,
		email: "ana@equipe.test",
		id: "ana",
		name: "Ana Souza",
		role: "attendant",
		unitIds: [],
		...changes,
	};
}

/** Units the account is limited to; undefined for who sees the whole company. */
function scopeOf({ scenario: { assignedUnits, company, role } }: Context) {
	if (role === "owner" || role === "superAdmin") return;
	return assignedUnits.map(slug => unitId(company, slug));
}

const staff = defineDomain(
	"staff",
	({ scenario: { company, units } }) => ({
		staff: [
			makeStaff({ email: "dona@equipe.test", id: "dona", name: "Dona Rita", role: "owner" }),
			makeStaff({ unitIds: units.map(slug => unitId(company, slug)) }),
		],
	}),
	{
		"DELETE /staff/{staffId}": ({ params }, state) => {
			findOr404(state.staff, params.staffId!, "STAFF_NOT_FOUND");
			removeById(state.staff, params.staffId!);
			return { ok: true };
		},
		"GET /staff": ({ query }, state, context) => {
			const unit = query.get("unitId");
			const scope = unit ? [unit] : scopeOf(context);
			return state.staff.filter(
				member => !scope || member.role === "owner" || member.unitIds.some(id => scope.includes(id)),
			);
		},
		"GET /staff/couriers": ({ query }, state) => {
			const unit = query.get("unitId");
			return state.staff.filter(
				member => member.role === "courier" && (!unit || member.unitIds.includes(unit)),
			);
		},
		"PATCH /staff/{staffId}": ({ body, params }, state) =>
			Object.assign(findOr404(state.staff, params.staffId!, "STAFF_NOT_FOUND"), body),
		"POST /staff": ({ body: { password: _password, ...body } }, state) => {
			if (state.staff.some(member => member.email === body.email)) return refuse(409, "EMAIL_TAKEN");
			if (body.role !== "owner" && !body.unitIds?.length) return refuse(422, "COURIER_UNIT_REQUIRED");
			const member = makeStaff({ unitIds: [], ...body, id: newId("staff") });
			state.staff.push(member);
			return member;
		},
		// Who is limited to units only replaces the assignments inside them.
		"PUT /staff/{staffId}/units": ({ body, params }, state, context) => {
			const member = findOr404(state.staff, params.staffId!, "STAFF_NOT_FOUND");
			const scope = scopeOf(context);
			const kept = scope ? member.unitIds.filter(id => !scope.includes(id)) : [];
			member.unitIds = [...kept, ...body.unitIds];
			return member;
		},
	},
);
export default staff;

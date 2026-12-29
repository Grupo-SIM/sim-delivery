import type { GetNeighborhoods200 } from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import { defineDomain, findOr404, newId, refuse, removeById, type Wire } from "../domain";
import units from "./units";

export type Neighborhood = Wire<GetNeighborhoods200[number]>;

/** In the city of the seeded units. */
export function makeNeighborhood(changes: Partial<Neighborhood> = {}): Neighborhood {
	return {
		city: "Recife",
		createdAt,
		id: "neighborhood",
		name: "Boa Vista",
		state: "PE",
		updatedAt: createdAt,
		zipCodeEnd: null,
		zipCodeStart: null,
		...changes,
	};
}

/** Catalog shared by every unit of the city. */
const neighborhoods = defineDomain(
	"neighborhoods",
	() => ({
		neighborhoods: [
			makeNeighborhood({ id: "boa-vista" }),
			makeNeighborhood({
				id: "gracas",
				name: "Graças",
				zipCodeEnd: "52011999",
				zipCodeStart: "52011000",
			}),
		],
		/** ZIP code suggested by name. */
		zipCodes: {} as Record<string, string>,
	}),
	{
		"DELETE /neighborhoods/{neighborhoodId}": ({ params }, state, context) => {
			const id = params.neighborhoodId!;
			findOr404(state.neighborhoods, id, "NEIGHBORHOOD_NOT_FOUND");
			removeById(state.neighborhoods, id);
			const { neighborhoods: byUnit } = context.state(units);
			for (const unitId of Object.keys(byUnit))
				byUnit[unitId] = byUnit[unitId]!.filter(row => row.neighborhoodId !== id);
			return { ok: true };
		},
		"GET /neighborhoods": (_, state) =>
			[...state.neighborhoods].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
		"GET /neighborhoods/zip-code": ({ query }, state) => ({
			zipCode: state.zipCodes[query.get("name")!] ?? null,
		}),
		"PATCH /neighborhoods/{neighborhoodId}": ({ body, params }, state) => {
			const neighborhood = findOr404(state.neighborhoods, params.neighborhoodId!, "NEIGHBORHOOD_NOT_FOUND");
			if (state.neighborhoods.some(each => each !== neighborhood && each.name === body.name))
				return refuse(409, "NEIGHBORHOOD_NAME_TAKEN");
			return Object.assign(neighborhood, body);
		},
		"POST /neighborhoods": ({ body }, state) => {
			const existing = state.neighborhoods.find(each => each.name === body.name && each.city === body.city);
			if (existing) return existing;
			const neighborhood = makeNeighborhood({ ...body, id: newId("neighborhood") });
			state.neighborhoods.push(neighborhood);
			return neighborhood;
		},
	},
);
export default neighborhoods;

import Elysia, { t } from "elysia";
import { CompanyScopeGuard } from "@/modules/users/guards";
import { GlobalPlugin } from "@/shared/infra/elysia/global";
import {
	CreateNeighborhoodBody,
	NeighborhoodListReturn,
	NeighborhoodReturn,
	NeighborhoodZipCodeSuggestionReturn,
	UpdateNeighborhoodBody,
} from "../../dtos";
import { CreateNeighborhood, DeleteNeighborhood, ListNeighborhoods, SuggestNeighborhoodZipCode, UpdateNeighborhood } from "../../useCases";

/** Global neighborhood catalog (name + base CEP per city), listed for the company's unit cities. Per-unit fee/time lives under `/units/:unitId/neighborhoods`. */
export const NeighborhoodsController = new Elysia({
	detail: {
		tags: ["Neighborhoods"],
	},
})
	.use([GlobalPlugin])
	.group("/neighborhoods", app =>
		app
			.decorate(({ prisma, ...injected }) => ({
				...injected,
				createNeighborhood: new CreateNeighborhood(prisma),
				deleteNeighborhood: new DeleteNeighborhood(prisma),
				listNeighborhoods: new ListNeighborhoods(prisma),
				prisma,
				suggestNeighborhoodZipCode: new SuggestNeighborhoodZipCode(prisma),
				updateNeighborhood: new UpdateNeighborhood(prisma),
			}))
			.get(
				"/",
				async ({ listNeighborhoods, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "units", "read");

					return listNeighborhoods.execute(scope.companyId);
				},
				{ response: NeighborhoodListReturn },
			)
			.get(
				"/zip-code",
				async ({ query, request, suggestNeighborhoodZipCode }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "units", "update");

					return suggestNeighborhoodZipCode.execute(scope.companyId, query.name);
				},
				{ query: t.Object({ name: t.String() }), response: NeighborhoodZipCodeSuggestionReturn },
			)
			.post(
				"/",
				async ({ body, createNeighborhood, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "units", "update");

					return createNeighborhood.execute(scope.companyId, body);
				},
				{ body: CreateNeighborhoodBody, response: NeighborhoodReturn },
			)
			.patch(
				"/:neighborhoodId",
				async ({ body, params, request, updateNeighborhood }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "units", "update");

					return updateNeighborhood.execute(scope.companyId, params.neighborhoodId, body);
				},
				{ body: UpdateNeighborhoodBody, response: NeighborhoodReturn },
			)
			.delete(
				"/:neighborhoodId",
				async ({ deleteNeighborhood, params, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "units", "update");

					await deleteNeighborhood.execute(scope.companyId, params.neighborhoodId);

					return { ok: true };
				},
				{ response: t.Object({ ok: t.Boolean() }) },
			),
	);

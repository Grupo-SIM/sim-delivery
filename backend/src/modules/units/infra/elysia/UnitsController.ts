import Elysia, { t } from "elysia";
import { CompanyScopeGuard } from "@/modules/users/guards";
import { GlobalPlugin } from "@/shared/infra/elysia/global";
import {
	CreateUnitBody,
	DeliveryZoneListReturn,
	SetUnitNeighborhoodsBody,
	UnitNeighborhoodListReturn,
	SetDeliveryZonesBody,
	SetUnitHoursBody,
	UnitHoursListReturn,
	UnitReturn,
	UnitWhatsAppQrReturn,
	UnitWhatsAppReturn,
	UnitWithStatusListReturn,
	UpdateUnitBody,
} from "../../dtos";
import {
	CreateUnit,
	DeleteUnit,
	GetUnitHours,
	ListDeliveryZones,
	ListUnitNeighborhoods,
	ListUnits,
	SetDeliveryZones,
	SetUnitNeighborhoods,
	SetUnitHours,
	UpdateUnit,
	UnitWhatsApp,
} from "../../useCases";

export const UnitsController = new Elysia({
	detail: {
		tags: ["Units"],
	},
})
	.use([GlobalPlugin])
	.group("/units", app =>
		app
			.decorate(({ prisma, ...injected }) => ({
				...injected,
				createUnit: new CreateUnit(prisma),
				deleteUnit: new DeleteUnit(prisma),
				getUnitHours: new GetUnitHours(prisma),
				listDeliveryZones: new ListDeliveryZones(prisma),
				listUnitNeighborhoods: new ListUnitNeighborhoods(prisma),
				listUnits: new ListUnits(prisma),
				prisma,
				setDeliveryZones: new SetDeliveryZones(prisma),
				setUnitNeighborhoods: new SetUnitNeighborhoods(prisma),
				setUnitHours: new SetUnitHours(prisma),
				updateUnit: new UpdateUnit(prisma),
				unitWhatsApp: new UnitWhatsApp(prisma),
			}))
			.get(
				"/",
				async ({ listUnits, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "units", "read");

					return listUnits.execute(scope.companyId, scope.role, scope.userId, request.headers.get("x-time-zone") ?? undefined);
				},
				{ response: UnitWithStatusListReturn },
			)
			.post(
				"/",
				async ({ body, createUnit, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "units", "create");

					return createUnit.execute(scope.companyId, body);
				},
				{ body: CreateUnitBody, response: UnitReturn },
			)
			.patch(
				"/:unitId",
				async ({ body, params, request, updateUnit }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "units", "update");
					CompanyScopeGuard.authorizeUnit(scope, params.unitId);

					return updateUnit.execute(scope.companyId, params.unitId, body);
				},
				{ body: UpdateUnitBody, response: UnitReturn },
			)
			.get(
				"/:unitId/whatsapp",
				async ({ params, request, unitWhatsApp }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "unitWhatsApp", "read");
					CompanyScopeGuard.authorizeUnit(scope, params.unitId);
					return unitWhatsApp.get(scope.companyId, params.unitId);
				},
				{ response: UnitWhatsAppReturn },
			)
			.post(
				"/:unitId/whatsapp/session",
				async ({ params, request, unitWhatsApp }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "unitWhatsApp", "manage");
					CompanyScopeGuard.authorizeUnit(scope, params.unitId);
					return unitWhatsApp.connect(scope.companyId, params.unitId);
				},
				{ response: UnitWhatsAppReturn },
			)
			.get(
				"/:unitId/whatsapp/qr",
				async ({ params, request, set, unitWhatsApp }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "unitWhatsApp", "read");
					CompanyScopeGuard.authorizeUnit(scope, params.unitId);
					set.headers["Cache-Control"] = "no-store";
					return { dataUrl: await unitWhatsApp.qr(scope.companyId, params.unitId) };
				},
				{ response: UnitWhatsAppQrReturn },
			)
			.post(
				"/:unitId/whatsapp/disconnect",
				async ({ params, request, unitWhatsApp }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "unitWhatsApp", "manage");
					CompanyScopeGuard.authorizeUnit(scope, params.unitId);
					return unitWhatsApp.disconnect(scope.companyId, params.unitId);
				},
				{ response: UnitWhatsAppReturn },
			)
			.get(
				"/:unitId/hours",
				async ({ getUnitHours, params, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "units", "read");
					CompanyScopeGuard.authorizeUnit(scope, params.unitId);

					return getUnitHours.execute(scope.companyId, params.unitId);
				},
				{ response: UnitHoursListReturn },
			)
			.put(
				"/:unitId/hours",
				async ({ body, params, request, setUnitHours }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "units", "update");
					CompanyScopeGuard.authorizeUnit(scope, params.unitId);

					return setUnitHours.execute(scope.companyId, params.unitId, body.hours);
				},
				{ body: SetUnitHoursBody, response: UnitHoursListReturn },
			)
			.get(
				"/:unitId/delivery-zones",
				async ({ listDeliveryZones, params, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "units", "read");
					CompanyScopeGuard.authorizeUnit(scope, params.unitId);

					return listDeliveryZones.execute(scope.companyId, params.unitId);
				},
				{ response: DeliveryZoneListReturn },
			)
			.put(
				"/:unitId/delivery-zones",
				async ({ body, params, request, setDeliveryZones }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "units", "update");
					CompanyScopeGuard.authorizeUnit(scope, params.unitId);

					return setDeliveryZones.execute(scope.companyId, params.unitId, body.zones);
				},
				{ body: SetDeliveryZonesBody, response: DeliveryZoneListReturn },
			)
			.get(
				"/:unitId/neighborhoods",
				async ({ listUnitNeighborhoods, params, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "units", "read");
					CompanyScopeGuard.authorizeUnit(scope, params.unitId);

					return listUnitNeighborhoods.execute(scope.companyId, params.unitId);
				},
				{ response: UnitNeighborhoodListReturn },
			)
			.put(
				"/:unitId/neighborhoods",
				async ({ body, params, request, setUnitNeighborhoods }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "units", "update");
					CompanyScopeGuard.authorizeUnit(scope, params.unitId);

					return setUnitNeighborhoods.execute(scope.companyId, params.unitId, body.neighborhoods);
				},
				{ body: SetUnitNeighborhoodsBody, response: UnitNeighborhoodListReturn },
			)
			.delete(
				"/:unitId",
				async ({ deleteUnit, params, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "units", "delete");
					CompanyScopeGuard.authorizeUnit(scope, params.unitId);

					await deleteUnit.execute(scope.companyId, params.unitId);

					return { ok: true };
				},
				{ response: t.Object({ ok: t.Boolean() }) },
			),
	);

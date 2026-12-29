import type {
	GetInventoryItems200,
	GetInventoryMovements200,
	GetInventoryOverview200,
} from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import { defineDomain, findOr404, newId, type Wire } from "../domain";
import { visibleUnitIds } from "./products";
import units from "./units";

export type InventoryItem = Wire<GetInventoryItems200[number]>;
export type InventoryMovement = Wire<GetInventoryMovements200[number]>;
type OverviewItem = Wire<GetInventoryOverview200["items"][number]>;

export interface Balance {
	averageCostCents: number;
	consumptionPerDay: number;
	inventoryItemId: string;
	quantity: number;
	reservedQuantity: number;
	unitId: string;
}

export const makeInventoryItem = (changes: Partial<InventoryItem> = {}): InventoryItem => ({
	active: true,
	createdAt,
	id: "item",
	name: "Insumo",
	unit: "unit",
	updatedAt: createdAt,
	...changes,
});

export const makeBalance = (changes: Partial<Balance> = {}): Balance => ({
	averageCostCents: 0,
	consumptionPerDay: 0,
	inventoryItemId: "item",
	quantity: 0,
	reservedQuantity: 0,
	unitId: "unit",
	...changes,
});

const settings = { consumptionWindowDays: 30, coverageTargetDays: 7 };

/** Seeds "Copo" (100 in stock, 10 reserved, 30 used a day) and "Farinha" (never moved), in every unit. */
const inventory = defineDomain(
	"inventory",
	context => ({
		balances: context.state(units).units.map(unit =>
			makeBalance({
				averageCostCents: 25,
				consumptionPerDay: 30,
				inventoryItemId: "copo",
				quantity: 100,
				reservedQuantity: 10,
				unitId: unit.id,
			}),
		),
		items: [
			makeInventoryItem({ id: "copo", name: "Copo" }),
			makeInventoryItem({ id: "farinha", name: "Farinha", unit: "gram" }),
		],
		movements: [] as InventoryMovement[],
	}),
	{
		"GET /inventory/items": ({ query }, { items }) =>
			items
				.filter(item => !query.has("active") || String(item.active) === query.get("active"))
				.toSorted((a, b) => a.name.localeCompare(b.name, "pt-BR")),
		"GET /inventory/movements": ({ query }, { movements }, context) => {
			const allowed = visibleUnitIds(context);
			const same = (name: "inventoryItemId" | "type" | "unitId", value: string) =>
				!query.has(name) || query.get(name) === value;
			return movements.filter(
				movement =>
					allowed.includes(movement.unitId) &&
					same("inventoryItemId", movement.inventoryItemId) &&
					same("type", movement.type) &&
					same("unitId", movement.unitId) &&
					movement.reason.toLowerCase().includes((query.get("search") ?? "").toLowerCase()),
			);
		},
		"GET /inventory/overview": ({ query }, state, context) => {
			const allowed = visibleUnitIds(context);
			const status = query.get("status") ?? "all";
			const search = (query.get("search") ?? "").trim().toLowerCase();
			const items = context
				.state(units)
				.units.filter(
					unit => allowed.includes(unit.id) && (!query.has("unitId") || query.get("unitId") === unit.id),
				)
				.flatMap(unit =>
					state.items
						.filter(item => item.active)
						.map((item): OverviewItem => {
							const balance =
								state.balances.find(each => each.unitId === unit.id && each.inventoryItemId === item.id) ??
								makeBalance();
							const available = balance.quantity - balance.reservedQuantity;
							const coverageDays = balance.consumptionPerDay ? available / balance.consumptionPerDay : null;
							return {
								alert: available < 0 || (coverageDays !== null && coverageDays < settings.coverageTargetDays),
								averageCostCents: balance.averageCostCents,
								consumptionPerDay: balance.consumptionPerDay,
								coverageDays,
								inventoryItemId: item.id,
								inventoryItemName: item.name,
								quantity: balance.quantity,
								reservedQuantity: balance.reservedQuantity,
								unit: item.unit as OverviewItem["unit"],
								unitId: unit.id,
								unitName: unit.name,
								valueCents: balance.quantity * balance.averageCostCents,
							};
						}),
				)
				.filter(
					item =>
						`${item.inventoryItemName} ${item.unitName}`.toLowerCase().includes(search) &&
						(status === "all" ||
							(status === "low" && item.alert) ||
							(status === "negative" && item.quantity < item.reservedQuantity) ||
							(status === "no_history" && item.coverageDays === null)),
				);
			return { items, settings };
		},
		"PATCH /inventory/items/{itemId}": ({ body, params }, { items }) =>
			Object.assign(findOr404(items, params.itemId!, "INVENTORY_ITEM_NOT_FOUND"), body),
		"POST /inventory/items": ({ body }, { items }) => {
			const item = makeInventoryItem({ ...body, id: newId("item"), name: body.name.trim() });
			items.push(item);
			return item;
		},
		"POST /inventory/movements": ({ body }, state, context) => {
			const unit = findOr404(context.state(units).units, body.unitId, "INVENTORY_SCOPE_INVALID");
			const item = findOr404(state.items, body.inventoryItemId, "INVENTORY_SCOPE_INVALID");
			let balance = state.balances.find(each => each.unitId === unit.id && each.inventoryItemId === item.id);
			if (!balance) {
				balance = makeBalance({ inventoryItemId: item.id, unitId: unit.id });
				state.balances.push(balance);
			}
			const before = balance.quantity;
			// A correction sets the balance; the others add to it or take from it.
			balance.quantity =
				body.type === "adjustment"
					? body.quantity
					: before + (body.type === "entry" ? body.quantity : -body.quantity);
			if (body.type === "entry")
				balance.averageCostCents =
					(Math.max(0, before) * balance.averageCostCents + body.quantity * body.unitCostCents) /
					(Math.max(0, before) + body.quantity);
			const movement: InventoryMovement = {
				balanceAfter: balance.quantity,
				createdAt,
				id: newId("movement"),
				inventoryItemId: item.id,
				inventoryItemName: item.name,
				quantity: balance.quantity - before,
				reason: body.reason ?? "",
				type: body.type,
				unitCostCents: body.unitCostCents ?? null,
				unitId: unit.id,
				unitName: unit.name,
			};
			state.movements.unshift(movement);
			return movement;
		},
	},
);
export default inventory;

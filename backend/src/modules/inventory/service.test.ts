import { describe, expect, it } from "bun:test";
import type { PrismaInstance } from "@/shared/infra/sql";
import { InventoryService } from "./service";

describe("InventoryService database errors", () => {
	it("rethrows failures that are not duplicate names", async () => {
		const failingCreate = {
			inventoryItem: {
				create: async () => {
					throw new Error("database down");
				},
			},
		} as unknown as PrismaInstance;
		await expect(
			new InventoryService(failingCreate).createItem("cmp_1", { name: "Sal", unit: "gram" }),
		).rejects.toThrow("database down");

		const failingUpdate = {
			inventoryItem: {
				findFirst: async () => ({ id: "item", name: "Sal" }),
				update: async () => {
					throw new Error("database down");
				},
			},
		} as unknown as PrismaInstance;
		await expect(
			new InventoryService(failingUpdate).updateItem("cmp_1", "item", { name: "Açúcar" }),
		).rejects.toThrow("database down");
	});
});

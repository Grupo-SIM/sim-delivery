import { beforeEach, describe, expect, it } from "bun:test";
import { installLocalStorageStub } from "./tests/local-storage-stub";

installLocalStorageStub();
const { cartOf, makeLineKey, useCartStore } = await import("./cart");
type CartItemInput = import("./cart").CartItemInput;

const base: CartItemInput = {
	id: "up_1",
	imageUrl: "",
	options: [],
	priceCents: 1000,
	productId: "p_1",
	title: "Pizza",
};
const option = {
	groupId: "g_1",
	groupName: "Sabor",
	optionId: "o_1",
	optionName: "Calabresa",
	priceDeltaCents: 200,
	quantity: 1,
};

const itemsOf = (unitId: string) => cartOf(useCartStore.getState(), unitId).items;

describe("cart store", () => {
	beforeEach(() => useCartStore.setState({ carts: {} }));

	it("uses deterministic option identity regardless of selection order", () => {
		expect(
			makeLineKey("up", [
				{ ...option, optionId: "b" },
				{ ...option, optionId: "a" },
			]),
		).toBe(
			makeLineKey("up", [
				{ ...option, optionId: "a" },
				{ ...option, optionId: "b" },
			]),
		);
	});

	it("merges matching selection combinations", () => {
		useCartStore.getState().addItem("u_1", { ...base, options: [option] }, 1);
		useCartStore.getState().addItem("u_1", { ...base, options: [option] }, 2);
		expect(itemsOf("u_1")).toHaveLength(1);
		expect(itemsOf("u_1")[0]?.quantity).toBe(3);
	});

	it("replaces a line and merges collision atomically", () => {
		useCartStore.getState().addItem("u_1", base, 1);
		useCartStore.getState().addItem("u_1", { ...base, options: [option] }, 2);
		const plain = itemsOf("u_1").find(item => item.options.length === 0)!;
		useCartStore
			.getState()
			.replaceItem("u_1", plain.lineKey, { ...base, options: [option] }, 3, "sem cebola");
		expect(itemsOf("u_1")).toHaveLength(1);
		expect(itemsOf("u_1")[0]?.quantity).toBe(5);
	});

	it("refreshes persisted images without changing cart selections or checkout key", () => {
		useCartStore.getState().addItem("u_1", { ...base, options: [option] }, 2, "sem cebola");
		const key = useCartStore.getState().getCheckoutIdempotencyKey("u_1");
		const original = itemsOf("u_1")[0]!;
		useCartStore.getState().syncImages("u_2", [{ id: base.id, imageUrl: "wrong.jpg" }]);
		expect(itemsOf("u_1")[0]).toEqual(original);
		expect(useCartStore.getState().getCheckoutIdempotencyKey("u_1")).toBe(key);
		useCartStore.getState().syncImages("u_1", [{ id: base.id, imageUrl: "product.jpg" }]);
		expect(itemsOf("u_1")[0]).toEqual({ ...original, imageUrl: "product.jpg" });
		const items = itemsOf("u_1");
		useCartStore.getState().syncImages("u_1", [{ id: base.id, imageUrl: "product.jpg" }]);
		expect(itemsOf("u_1")).toBe(items);
		useCartStore.getState().syncImages("u_1", []);
		expect(itemsOf("u_1")).toBe(items);
		useCartStore.getState().syncImages("u_1", [{ id: base.id, imageUrl: "" }]);
		expect(itemsOf("u_1")[0]?.imageUrl).toBe("");
	});

	it("keeps a checkout key through retries and replaces it after a cart change", () => {
		useCartStore.getState().addItem("u_1", base, 1);
		const first = useCartStore.getState().getCheckoutIdempotencyKey("u_1");

		expect(useCartStore.getState().getCheckoutIdempotencyKey("u_1")).toBe(first);

		useCartStore.getState().setQuantity("u_1", base.id, 2);
		expect(useCartStore.getState().getCheckoutIdempotencyKey("u_1")).not.toBe(first);
	});

	it("keeps a cart per unit and clears only the chosen one", () => {
		useCartStore.getState().addItem("u_1", base, 1);
		useCartStore.getState().addItem("u_2", { ...base, id: "up_2", title: "Suco" }, 2);

		expect(itemsOf("u_1")).toMatchObject([{ quantity: 1, title: "Pizza" }]);
		expect(itemsOf("u_2")).toMatchObject([{ quantity: 2, title: "Suco" }]);

		useCartStore.getState().clear("u_2");
		expect(itemsOf("u_2")).toEqual([]);
		expect(itemsOf("u_1")).toMatchObject([{ quantity: 1, title: "Pizza" }]);

		useCartStore.getState().addItem("u_1", { ...base, id: "up_3", title: "Bolo" }, 1);
		expect(itemsOf("u_1")).toHaveLength(2);
		expect(itemsOf("u_2")).toEqual([]);
	});

	it("keeps the checkout key and tracking state per unit", () => {
		useCartStore.getState().addItem("u_1", base, 1);
		useCartStore.getState().addItem("u_2", base, 1);
		const first = useCartStore.getState().getCheckoutIdempotencyKey("u_1");
		const second = useCartStore.getState().getCheckoutIdempotencyKey("u_2");
		expect(first).not.toBe(second);
		useCartStore.getState().markCheckoutTracked("u_1");

		useCartStore.getState().setQuantity("u_1", base.id, 2);
		expect(useCartStore.getState().getCheckoutIdempotencyKey("u_1")).not.toBe(first);
		expect(useCartStore.getState().getCheckoutIdempotencyKey("u_2")).toBe(second);
		expect(cartOf(useCartStore.getState(), "u_1").checkoutTracked).toBe(true);
		expect(cartOf(useCartStore.getState(), "u_2").checkoutTracked).toBe(false);
		useCartStore.getState().markCheckoutTracked("u_2");
		expect(cartOf(useCartStore.getState(), "u_2").checkoutTracked).toBe(true);
	});
});

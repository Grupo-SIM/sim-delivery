import { describe, expect, it, spyOn } from "bun:test";
import type { PrismaInstance } from "@/shared/infra/sql";
import { CancelExpiredUnpaidOrders, startExpiredUnpaidOrderCancellation } from "./CancelExpiredUnpaidOrders";

describe("CancelExpiredUnpaidOrders", () => {
	it("cancels expired unpaid orders without notifying their customers", async () => {
		process.env.COMPANY_SLUG = "zero-grau";
		const findManyCalls: unknown[] = [];
		const updateManyCalls: unknown[] = [];
		const statusEvents: unknown[] = [];
		const prisma = {
			$transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
			cashbackLedger: {
				aggregate: async () => ({ _sum: { amount: 0 } }),
				createMany: async () => ({ count: 0 }),
			},
			coupon: { updateMany: async () => ({ count: 0 }) },
			inventoryReservation: { findMany: async () => [], updateMany: async () => ({ count: 0 }) },
			loyaltyLedger: {
				aggregate: async () => ({ _sum: { amount: 0 } }),
				createMany: async () => ({ count: 0 }),
			},
			order: {
				findMany: async (args: unknown) => {
					findManyCalls.push(args);
					return [
						{
							company: {
								orderStatusWhatsAppTemplates: null,
								whatsAppConnection: { connectedPhone: "+5511999999999", sessionName: "company-session" },
							},
							customer: { phone: "5511999999999" },
							displayNumber: 154,
							id: "ord_1",
						},
					];
				},
				updateMany: async (args: unknown) => {
					updateManyCalls.push(args);
					return { count: 1 };
				},
			},
			orderItem: { findMany: async () => [] },
			orderStatusEvent: { create: async (args: unknown) => statusEvents.push(args) },
		} as unknown as PrismaInstance;

		const cancelled = await new CancelExpiredUnpaidOrders(prisma).execute(
			new Date("2026-07-23T12:00:00.000Z"),
		);

		expect(cancelled).toBe(1);
		expect(findManyCalls).toEqual([
			expect.objectContaining({ where: expect.objectContaining({ company: { slug: "zero-grau" } }) }),
		]);
		expect(updateManyCalls).toEqual([
			expect.objectContaining({
				data: { cancelReason: "Pagamento não confirmado em até 1 hora.", status: "falta_de_pagamento" },
				where: expect.objectContaining({
					id: "ord_1",
					status: "awaiting_payment",
				}),
			}),
		]);
		expect(statusEvents).toEqual([{ data: { orderId: "ord_1", status: "falta_de_pagamento" } }]);
	});

	it("does not cancel when payment confirmation wins the update race", async () => {
		const prisma = {
			$transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
			cashbackLedger: {
				aggregate: async () => ({ _sum: { amount: 0 } }),
				createMany: async () => ({ count: 0 }),
			},
			coupon: { updateMany: async () => ({ count: 0 }) },
			inventoryReservation: { findMany: async () => [], updateMany: async () => ({ count: 0 }) },
			loyaltyLedger: {
				aggregate: async () => ({ _sum: { amount: 0 } }),
				createMany: async () => ({ count: 0 }),
			},
			order: {
				findMany: async () => [
					{
						company: { orderStatusWhatsAppTemplates: null },
						customer: { phone: "5511999999999" },
						displayNumber: 154,
						id: "ord_1",
					},
				],
				updateMany: async () => ({ count: 0 }),
			},
			orderItem: { findMany: async () => [] },
			orderStatusEvent: { create: async () => undefined },
		} as unknown as PrismaInstance;

		expect(await new CancelExpiredUnpaidOrders(prisma).execute()).toBe(0);
	});
});

describe("expiration worker", () => {
	const quiet = async (run: (logged: unknown[]) => Promise<void>) => {
		const logged: unknown[] = [];
		const error = spyOn(console, "error").mockImplementation((...args) => void logged.push(args));
		const slug = process.env.COMPANY_SLUG;
		process.env.COMPANY_SLUG = "demo";
		try {
			await run(logged);
		} finally {
			error.mockRestore();
			if (slug === undefined) delete process.env.COMPANY_SLUG;
			else process.env.COMPANY_SLUG = slug;
		}
	};

	it("does nothing without a company", async () => {
		await quiet(async () => {
			process.env.COMPANY_SLUG = " ";
			expect(await new CancelExpiredUnpaidOrders({} as PrismaInstance).execute()).toBe(0);
		});
	});

	it("keeps going when one order fails", async () => {
		await quiet(async logged => {
			let calls = 0;
			const prisma = {
				$transaction: async () => {
					calls += 1;
					if (calls === 1) throw new Error("deadlock");
					return { count: 1 };
				},
				order: { findMany: async () => [{ id: "ord_1" }, { id: "ord_2" }] },
			} as unknown as PrismaInstance;
			expect(await new CancelExpiredUnpaidOrders(prisma).execute()).toBe(1);
			expect(logged).toHaveLength(1);
		});
	});

	it("runs at once and every minute until stopped, surviving a database failure", async () => {
		await quiet(async logged => {
			let runs = 0;
			const prisma = {
				order: {
					findMany: async () => {
						runs += 1;
						if (runs === 1) throw new Error("offline");
						return [];
					},
				},
			} as unknown as PrismaInstance;
			const interval = spyOn(globalThis, "setInterval");
			const clear = spyOn(globalThis, "clearInterval");
			try {
				const stop = startExpiredUnpaidOrderCancellation(prisma);
				await Bun.sleep(0);
				expect({ logged: logged.length, runs }).toEqual({ logged: 1, runs: 1 });
				const [tick, every] = interval.mock.calls[0] as unknown as [() => void, number];
				expect(every).toBe(60_000);
				tick();
				await Bun.sleep(0);
				expect({ logged: logged.length, runs }).toEqual({ logged: 1, runs: 2 });
				stop();
				expect(clear).toHaveBeenCalledWith(interval.mock.results[0]!.value);
			} finally {
				interval.mockRestore();
				clear.mockRestore();
			}
		});
	});
});

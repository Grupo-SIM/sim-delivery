import { describe, expect, it } from "bun:test";
import type { PrismaInstance } from "@/shared/infra/sql";
import { ClaimOrderDraft } from "./ClaimOrderDraft";

type Row = { expiresAt: Date; id: string; payload: unknown; userId: string | null };

function fakePrisma(row: Row) {
	return {
		orderDraft: {
			findUniqueOrThrow: async () => row,
			updateMany: async ({ data, where }: { data: { userId: string }; where: { expiresAt: { gt: Date }; OR: { userId: string | null }[] } }) => {
				const open = row.expiresAt > where.expiresAt.gt && where.OR.some(clause => clause.userId === row.userId);
				if (open) row.userId = data.userId;
				return { count: open ? 1 : 0 };
			},
		},
	} as unknown as PrismaInstance;
}

const now = new Date("2026-12-19T12:00:00Z");
const payload = { deliveryMethod: "delivery", items: [], slug: "c", unitSlug: "u" };

describe("ClaimOrderDraft", () => {
	it("associates an open draft to the user and returns its cart", async () => {
		const row: Row = { expiresAt: new Date("2026-12-20T00:00:00Z"), id: "d1", payload, userId: null };
		expect(await new ClaimOrderDraft(fakePrisma(row)).execute("u1", "d1", now)).toEqual(payload as never);
		expect(row.userId).toBe("u1");
	});

	it("rejects expired drafts and drafts claimed by someone else", async () => {
		const expired: Row = { expiresAt: new Date("2026-12-18T00:00:00Z"), id: "d1", payload, userId: null };
		await expect(new ClaimOrderDraft(fakePrisma(expired)).execute("u1", "d1", now)).rejects.toThrow();
		const taken: Row = { expiresAt: new Date("2026-12-20T00:00:00Z"), id: "d2", payload, userId: "u2" };
		await expect(new ClaimOrderDraft(fakePrisma(taken)).execute("u1", "d2", now)).rejects.toThrow();
	});
});

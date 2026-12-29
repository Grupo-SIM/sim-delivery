import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { prisma } from "../support/factories";
import { type Panel, startPanel } from "../support/panel";

const read = "GET /units/{unitId}/whatsapp";
const connect = "POST /units/{unitId}/whatsapp/session";
const qr = "GET /units/{unitId}/whatsapp/qr";
const disconnect = "POST /units/{unitId}/whatsapp/disconnect";

let panel: Panel;
beforeAll(async () => {
	panel = await startPanel();
}, 90_000);
afterAll(() => panel?.stop());

/** Sessions of WAHA, which is up. */
let sessions: Map<string, { config: unknown; me?: { id: string }; name: string; status: string }>;
beforeEach(async () => {
	sessions = new Map();
	await prisma.unitWhatsAppConnection.deleteMany();
	panel.api.backend.waha.reply = ({ body, method, path }) => {
		if (path.endsWith("/auth/qr")) return new Response("qr", { headers: { "content-type": "image/png" } });
		if (method === "POST" && path === "/api/sessions") {
			const { config, name } = body as { config: unknown; name: string };
			sessions.set(name, { config, name, status: "SCAN_QR_CODE" });
			return sessions.get(name);
		}
		const [name, action] = path.replace("/api/sessions/", "").split("/") as [string, string?];
		const session = sessions.get(name);
		if (!session) return new Response(null, { status: 404 });
		if (action === "logout") Object.assign(session, { me: undefined, status: "STOPPED" });
		return session;
	};
});
const of = ({ id: unitId }: { id: string }) => ({ params: { unitId } });
const connection = ({ id: unitId }: { id: string }) =>
	prisma.unitWhatsAppConnection.findUnique({ where: { unitId } });
const connected = ({ companyId, id: unitId }: { companyId: string; id: string }) =>
	prisma.unitWhatsAppConnection.create({
		data: { companyId, lastStatus: "WORKING", sessionName: `session-${unitId}`, unitId },
	});

describe("WhatsApp of a unit", () => {
	test("a manager connects the phone by QR code, follows its state and disconnects it", async () => {
		const { company, manager, unit } = panel;
		const sessionName = `sim-delivery_${company.slug}_${unit.slug}`;
		expect(await manager.call(read, of(unit))).toMatchObject({
			body: { configured: false, status: null },
			status: 200,
		});
		expect(await manager.call(connect, of(unit))).toMatchObject({
			body: { configured: true, sessionName, status: "SCAN_QR_CODE" },
			status: 200,
		});
		expect(await connection(unit)).toMatchObject({ companyId: company.id, sessionName });
		const image = await manager.call(qr, of(unit));
		expect(image).toMatchObject({
			body: { dataUrl: `data:image/png;base64,${Buffer.from("qr").toString("base64")}` },
			status: 200,
		});
		expect(image.response.headers.get("cache-control")).toBe("no-store");
		Object.assign(sessions.get(sessionName)!, { me: { id: "5581999999999@c.us" }, status: "WORKING" });
		expect((await manager.call(read, of(unit))).body).toMatchObject({
			connectedPhone: "+5581999999999",
			status: "WORKING",
		});
		expect(await manager.call(disconnect, of(unit))).toMatchObject({
			body: { connectedPhone: null, status: "STOPPED" },
			status: 200,
		});
		expect(await connection(unit)).toMatchObject({ connectedPhone: null, lastStatus: "STOPPED" });
	});

	test("without a connection there is no QR code nor anything to disconnect", async () => {
		const { manager, unit } = panel;
		for (const name of [qr, disconnect])
			expect(await manager.call(name, of(unit))).toMatchObject({
				body: { error: "WHATSAPP_NOT_CONFIGURED" },
				status: 404,
			});
		expect(await connection(unit)).toBeNull();
	});

	test("the session of another unit is not taken over", async () => {
		const { company, manager, otherUnit, unit } = panel;
		const name = `sim-delivery_${company.slug}_${unit.slug}`;
		const metadata = { "sim-delivery.companyId": company.id, "sim-delivery.unitId": otherUnit.id };
		sessions.set(name, { config: { metadata }, name, status: "WORKING" });
		expect(await manager.call(connect, of(unit))).toMatchObject({
			body: { error: "WHATSAPP_SESSION_CONFLICT" },
			status: 409,
		});
		expect(await connection(unit)).toMatchObject({ connectedPhone: null, lastStatus: null });
	});

	test("while WAHA is down the panel keeps the last state, and connecting reports it", async () => {
		const { manager, unit } = panel;
		await connected(unit);
		panel.api.backend.waha.reply = () => undefined;
		const { body, status } = await manager.call(read, of(unit));
		expect({ body, status }).toMatchObject({ body: { configured: true, status: "WORKING" }, status: 200 });
		expect(body.lastError).toBeTruthy();
		for (const name of [connect, qr, disconnect])
			expect(await manager.call(name, of(unit))).toMatchObject({
				body: { error: "WHATSAPP_UNAVAILABLE" },
				status: 502,
			});
		expect(await connection(unit)).toMatchObject({ lastStatus: "WORKING" });
	});

	test.each([read, connect, qr, disconnect])("%s reaches only the assigned units", async name => {
		const { attendant, courier, foreignUnit, manager, otherUnit, owner, statuses, unit } = panel;
		const before = [await connected(unit), await connected(otherUnit), await connected(foreignUnit)];
		const asked = panel.api.backend.waha.requests.length;
		expect(await statuses(name, of(unit), attendant, courier)).toEqual([401, 403, 403]);
		expect((await manager.call(name, of(otherUnit))).status).toBe(403);
		expect(await owner.call(name, of(foreignUnit))).toMatchObject({
			body: { error: "UNIT_NOT_FOUND" },
			status: 404,
		});
		expect(panel.api.backend.waha.requests).toHaveLength(asked);
		expect(await Promise.all([unit, otherUnit, foreignUnit].map(connection))).toEqual(before);
	});
});

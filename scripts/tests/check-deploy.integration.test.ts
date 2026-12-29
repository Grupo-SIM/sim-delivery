import { afterEach, expect, test } from "bun:test";

let stop: () => void = () => undefined;
afterEach(() => stop());

/** A store whose page, API and CDN share one local server. */
async function check(
	overrides: { cors?: boolean; iconType?: string; slug?: string; units?: unknown[] } = {},
) {
	const { cors = true, iconType = "image/svg+xml", slug = "acme", units = [{}] } = overrides;
	const methods = new Set<string>();
	const server = Bun.serve({
		fetch(request) {
			methods.add(request.method);
			const { origin, pathname } = new URL(request.url);
			const headers: Record<string, string> = cors ? { "access-control-allow-origin": origin } : {};
			if (pathname === "/branding/")
				return Response.json(
					{
						companySlug: slug,
						fontFamilyUrl: `${origin}/font.woff2`,
						logoUrl: `${origin}/logo.png`,
					},
					{ headers },
				);
			if (pathname === "/public/units") return Response.json(units);
			if (pathname === "/font.woff2") return new Response("font", { headers });
			if (/\.(png|svg)$/.test(pathname))
				return new Response("icon", { headers: { "content-type": iconType } });
			return new Response('<link rel="icon" href="/favicon.svg">', {
				headers: { "content-type": "text/html" },
			});
		},
		hostname: "127.0.0.1",
		port: 0,
	});
	stop = () => server.stop(true);
	const site = `http://127.0.0.1:${server.port}`;
	const child = Bun.spawn([process.execPath, `${import.meta.dir}/../check-deploy.ts`, `${site}=acme`], {
		env: { ...process.env, CHECK_API_URL: site },
		stdout: "pipe",
	});
	const output = await new Response(child.stdout).text();
	return { code: await child.exited, methods: [...methods], output };
}

test("accepts a healthy store using only GET requests", async () => {
	expect(await check()).toMatchObject({
		code: 0,
		methods: ["GET"],
		output: expect.stringContaining(": ok"),
	});
});

test.each([
	[{ slug: "other" }, 'serves "other" instead of "acme"'],
	[{ units: [] }, "no unit is published"],
	[{ iconType: "text/html" }, "icon"],
	[{ cors: false }, "the CDN does not allow"],
])("reports %j", async (overrides, problem) => {
	const { code, output } = await check(overrides);
	expect(code).toBe(1);
	expect(output).toContain(problem);
});

/**
 * Builds the web image content and runs the browser scenarios against it.
 *
 * Usage: bun run test:browser [playwright arguments]
 *
 * The company variables are set but empty: a local .env would otherwise bake one company into the build and hide
 * the failures of the shared image.
 */
const root = new URL("..", import.meta.url).pathname;
const env = {
	...process.env,
	COMPANY_SLUG: "",
	VITE_API_URL: "",
	VITE_APP_URL: "",
	VITE_CDN_URL: "",
	VITE_COMPANY_SLUG: "",
};

async function run(command: string[], extra: Record<string, string> = {}) {
	const child = Bun.spawn(command, {
		cwd: root,
		env: { ...env, ...extra },
		stderr: "inherit",
		stdout: "inherit",
	});
	const code = await child.exited;
	if (code) process.exit(code);
}

await run(["bun", "run", "build"], { NODE_ENV: "production" });
await run(["bunx", "--no-install", "playwright", "test", ...process.argv.slice(2)]);

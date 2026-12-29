import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Api, startApi } from "./support/api";
import { startBackend } from "./support/server";

let api: Api;
beforeAll(async () => {
	api = await startApi();
}, 90_000);
afterAll(() => api?.stop());

test.each([
	["SIMPAY_API_URL", "https://simpay-back.simintermediacoes.com"],
	["SIMPAY_API_URL", ""],
	["WAHA_BASE_URL", "https://waha.example.test"],
	["S3_ENDPOINT", "https://s3.example.test"],
	["MAIL_HOST", "smtp.example.test"],
	["DATABASE_URL", "postgresql://db.example.test/app"],
	["TEST_OUTSIDE_URL", "https://viacep.com.br"],
])("a test server does not start with %s at %s", async (name, address) => {
	await expect(startBackend({ [name]: address })).rejects.toThrow(name);
});

test("an address written in the code reaches the fake, never the real service", async () => {
	const { outside } = api.backend;
	outside.reply = ({ path }) =>
		path === "https://viacep.com.br/ws/50010000/json/"
			? {
					bairro: "Santo Antônio",
					cep: "50010-000",
					localidade: "Recife",
					logradouro: "Rua do Sol",
					uf: "PE",
				}
			: undefined;
	const { body, status } = await api.visitor.call("GET /cep/{cep}", {
		params: { cep: "50010000" },
		record: false,
	});
	expect(status).toBe(200);
	expect(JSON.stringify(body)).toContain("Rua do Sol");
	expect(outside.requests.map(({ path }) => new URL(path).host)).toContain("viacep.com.br");
});

test("a route outside the contract or without its parameters is refused before the request", async () => {
	await expect(api.visitor.call("GET /nothing")).rejects.toThrow("not in the contract");
	await expect(api.visitor.call("GET /cep/{cep}")).rejects.toThrow("needs the parameter cep");
});

import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Api, startApi } from "../support/api";

let api: Api;
beforeAll(async () => {
	api = await startApi();
}, 90_000);
afterAll(() => api?.stop());

const VIACEP = "https://viacep.com.br/ws/50050000/json/";
const BRASILAPI = "https://brasilapi.com.br/api/cep/v2/50050000";
const street = {
	bairro: "Boa Vista",
	cep: "50050-000",
	localidade: "Recife",
	logradouro: "Rua Dois",
	uf: "PE",
};
const address = {
	addressLine: "Rua Dois",
	city: "Recife",
	complement: "",
	neighborhood: "Boa Vista",
	state: "PE",
	zipCode: "50050000",
};

/** Answers by address; whatever is left out is down. Returns what was asked of them meanwhile. */
async function lookup(cep: string, answers: Record<string, unknown>) {
	const { outside } = api.backend;
	const before = outside.requests.length;
	outside.reply = ({ path }) => answers[path];
	const { body, status } = await api.visitor.call("GET /cep/{cep}", { params: { cep } });
	return { asked: outside.requests.slice(before).map(({ path }) => path), body, status };
}

test("a buyer without an account gets the address and its coordinates", async () => {
	const coordinates = { latitude: "-8.05", longitude: "-34.88" };
	const found = await lookup("50050-000", { [BRASILAPI]: { location: { coordinates } }, [VIACEP]: street });
	expect(found).toEqual({
		asked: [VIACEP, BRASILAPI],
		body: { ...address, latitude: -8.05, longitude: -34.88 },
		status: 200,
	});
});

test("without coordinates the address is still found", async () => {
	for (const answers of [{}, { [BRASILAPI]: { location: {} } }])
		expect(await lookup("50050000", { [VIACEP]: street, ...answers })).toMatchObject({
			body: { ...address, latitude: null, longitude: null },
			status: 200,
		});
});

test("an unknown CEP, or a service that is down, is reported as not found", async () => {
	for (const answers of [{ [VIACEP]: { erro: true } }, {}])
		expect(await lookup("50050000", answers)).toMatchObject({
			body: { error: "CEP_NOT_FOUND" },
			status: 404,
		});
});

test("a malformed CEP is refused without asking anyone", async () => {
	for (const cep of ["5005000", "500500001", "abc"])
		expect(await lookup(cep, { [VIACEP]: street })).toEqual({
			asked: [],
			body: { error: "INVALID_CEP" },
			status: 400,
		});
});

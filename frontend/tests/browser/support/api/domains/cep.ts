import type { GetCepByCep200 } from "@/lib/api/generated/api";
import { defineDomain, refuse, type Wire } from "../domain";

/** Addresses by zip code, digits only. */
const cep = defineDomain(
	"cep",
	() => ({
		addresses: {
			"51020000": {
				addressLine: "Avenida Boa Viagem",
				city: "Recife",
				complement: "",
				latitude: -8.11,
				longitude: -34.89,
				neighborhood: "Boa Viagem",
				state: "PE",
				zipCode: "51020000",
			},
		} as Record<string, Wire<GetCepByCep200>>,
	}),
	{ "GET /cep/{cep}": ({ params }, state) => state.addresses[params.cep!] ?? refuse(404, "CEP_NOT_FOUND") },
);
export default cep;

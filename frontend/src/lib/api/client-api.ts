import { createClient } from "@hyoretsu/kubb/client";
import ky from "ky";
import { takeEarlyResponse } from "@/lib/early-fetch";
import { runtimeConfig } from "@/lib/runtime-config";

export type { Client, RequestConfig, ResponseConfig, ResponseErrorConfig } from "@hyoretsu/kubb/client";
export default createClient(
	ky.extend({
		baseUrl: runtimeConfig.apiUrl,
		credentials: "include",
		fetch: async (input, init) => {
			const early = await takeEarlyResponse(input instanceof Request ? input.url : String(input));
			return early?.ok ? early : fetch(input, init);
		},
		hooks: {
			beforeRequest: [
				({ request }) => {
					if (typeof window === "undefined") return;

					const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
					if (timeZone) request.headers.set("X-Time-Zone", timeZone);
				},
			],
		},
		timeout: false,
	}),
);

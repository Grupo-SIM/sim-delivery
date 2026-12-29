import { until } from "./server";

export interface ServerEvent {
	data: Record<string, unknown>;
	event: string;
}

/** Keeps what an open stream of events delivers. Close it, or the server holds the connection. */
export function listen(response: Response) {
	const received: ServerEvent[] = [];
	const reader = response.body!.getReader();
	const read = async () => {
		const decoder = new TextDecoder();
		let buffer = "";
		while (true) {
			const { done, value } = await reader.read();
			if (done) return;
			buffer += decoder.decode(value, { stream: true });
			const messages = buffer.split("\n\n");
			buffer = messages.pop()!;
			for (const message of messages) {
				const field = (name: string) => new RegExp(`^${name}: (.*)$`, "m").exec(message)?.[1];
				const event = field("event");
				if (event) received.push({ data: JSON.parse(field("data")!), event });
			}
		}
	};
	void read().catch(() => undefined);
	return {
		close: () => reader.cancel(),
		received,
		waitFor: (label: string, matches: (event: ServerEvent) => boolean) =>
			until(label, () => received.find(matches)),
	};
}

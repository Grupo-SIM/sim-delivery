import { randomInt } from "node:crypto";

/** Random 4-digit, zero-padded code the courier asks for to informally confirm the recipient. */
export function generateDeliveryCode(): string {
	return String(randomInt(0, 10_000)).padStart(4, "0");
}

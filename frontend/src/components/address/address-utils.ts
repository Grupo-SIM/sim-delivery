import type { AddressValue } from "./AddressForm";

export interface SavedAddress {
	addressLine: string;
	city: string | null;
	complement: string | null;
	id: string;
	isDefault: boolean;
	latitude: number | null;
	longitude: number | null;
	neighborhood: string | null;
	number: string;
	reference: string | null;
	state: string | null;
	zipCode: string;
}

export function toAddressValue(address: SavedAddress): AddressValue {
	return {
		addressLine: address.addressLine,
		city: address.city ?? "",
		complement: address.complement ?? "",
		latitude: address.latitude,
		longitude: address.longitude,
		neighborhood: address.neighborhood ?? "",
		number: address.number,
		reference: address.reference ?? "",
		state: address.state ?? "",
		zipCode: address.zipCode,
	};
}

export function toAddressRequestData(address: AddressValue) {
	return {
		addressLine: address.addressLine,
		city: address.city || undefined,
		complement: address.complement || undefined,
		latitude: address.latitude,
		longitude: address.longitude,
		neighborhood: address.neighborhood || undefined,
		number: address.number,
		reference: address.reference || undefined,
		state: address.state || undefined,
		zipCode: address.zipCode,
	};
}

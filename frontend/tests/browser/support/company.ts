export interface Company {
	address: string;
	color: string;
	domain: string;
	font: string;
	name: string;
	product: string;
	slug: string;
	/** Name of the unit with the slug "centro", the only one unless `openApp` receives more. */
	unit: string;
}

export const companies = [
	{
		address: "Rua das Palmeiras",
		color: "#7c3aed",
		domain: "pedidos.aurora.test",
		font: "Lora",
		name: "Padaria Aurora",
		product: "Bolo de rolo",
		slug: "padaria-aurora",
		unit: "Aurora Centro",
	},
	{
		address: "Avenida do Porto",
		color: "#ea580c",
		domain: "loja.brisa.test",
		font: "Oswald",
		name: "Sucos Brisa",
		product: "Suco de caju",
		slug: "sucos-brisa",
		unit: "Brisa Praia",
	},
] as const satisfies Company[];

/** Id of a unit of the company, from its slug. */
export const unitId = (company: Company, unitSlug = "centro") => `unit-${company.slug}-${unitSlug}`;

/** Fixed date of every seeded record. */
export const createdAt = "2026-01-01T12:00:00.000Z";

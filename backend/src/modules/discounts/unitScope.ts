/** Discounts somebody restricted to `unitIds` works with: those reaching the units and those of every unit. */
export const discountsOfUnits = (unitIds?: string[]) =>
	unitIds ? { OR: [{ unitIds: { isEmpty: true } }, { unitIds: { hasSome: unitIds } }] } : {};

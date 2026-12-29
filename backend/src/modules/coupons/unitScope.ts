/** Coupons somebody restricted to `unitIds` works with: those of the units and the company-wide ones. */
export const couponsOfUnits = (unitIds?: string[]) =>
	unitIds ? { OR: [{ unitId: null }, { unitId: { in: unitIds } }] } : {};

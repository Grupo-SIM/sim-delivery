import { createPermix } from "permix";
import type { Role } from "./roles";
import type { PermissionSchema } from "./schema";

/**
 * Builds the Permix instance for a given user, encoding the docs/03 matrix.
 *
 * `superAdmin` is the only cross-tenant role; all others are company-scoped (the
 * `companyId` filter is enforced by module guards, not here).
 */
export function createPermissions(role: Role) {
	const permix = createPermix<PermissionSchema>();

	const isSuper = role === "superAdmin";
	const isOwner = role === "owner";
	const isUnitOwner = role === "unitOwner";
	const isManager = role === "manager";
	const isAttendant = role === "attendant";
	const isKitchen = role === "kitchen";
	const isCourier = role === "courier";
	const isCustomer = role === "customer";

	if (isSuper) {
		permix.setup({
			branding: { read: true, update: true },
			company: { create: true, delete: true, read: true, update: true },
			coupons: { apply: true, create: true, delete: true, read: true, update: true },
			customers: { read: true, update: true },
			deliveries: { assign: true, read: true, updateStatus: true },
			inventory: { create: true, read: true, update: true },
			menu: { create: true, delete: true, read: true, update: true, updateAvailability: true },
			orders: { closeDay: true, create: true, print: true, read: true, updateStatus: true },
			receiptTemplate: { read: true, update: true },
			reports: { dashboard: true, read: true },
			reviews: { create: true, read: true },
			staff: {
				assignOperational: true,
				invite: true,
				inviteOwner: true,
				read: true,
				remove: true,
				setRole: true,
			},
			units: { create: true, delete: true, read: true, update: true },
			unitWhatsApp: { manage: true, read: true },
			withdrawals: { configure: true, read: true, request: true },
		});
		return permix;
	}

	// Company management (owner + manager). "mgmt" = operational management access.
	const mgmt = isOwner || isUnitOwner || isManager;
	// Anyone who works a store and may read catalog/units.
	const staffRead = mgmt || isAttendant || isKitchen || isCourier;

	permix.setup({
		branding: {
			read: staffRead,
			update: isOwner,
		},
		company: {
			create: false,
			delete: false,
			read: false,
			update: false,
		},
		coupons: {
			apply: mgmt || isAttendant,
			create: mgmt,
			delete: mgmt,
			read: mgmt,
			update: mgmt,
		},
		customers: {
			read: mgmt || isAttendant,
			update: mgmt,
		},
		deliveries: {
			assign: mgmt || isAttendant,
			read: mgmt || isAttendant || isCourier,
			updateStatus: mgmt || isAttendant || isCourier,
		},
		inventory: {
			create: mgmt,
			read: mgmt || isAttendant,
			update: mgmt,
		},
		menu: {
			create: mgmt,
			delete: mgmt,
			read: staffRead || isCustomer,
			update: mgmt,
			updateAvailability: mgmt || isAttendant,
		},
		orders: {
			closeDay: mgmt || isAttendant,
			create: mgmt || isAttendant || isCustomer,
			print: mgmt || isAttendant || isKitchen,
			read: mgmt || isAttendant || isKitchen || isCourier || isCustomer,
			updateStatus: mgmt || isAttendant || isKitchen || isCourier,
		},
		receiptTemplate: { read: mgmt, update: mgmt },
		reports: { dashboard: mgmt, read: mgmt },
		reviews: {
			create: isCustomer,
			read: mgmt,
		},
		staff: {
			assignOperational: isAttendant,
			invite: mgmt,
			inviteOwner: isOwner,
			read: mgmt || isAttendant || isKitchen,
			remove: mgmt,
			setRole: mgmt,
		},
		units: {
			create: isOwner,
			delete: isOwner,
			read: staffRead || isCustomer,
			update: mgmt,
		},
		unitWhatsApp: {
			manage: mgmt,
			read: mgmt,
		},
		withdrawals: { configure: false, read: isOwner || isUnitOwner, request: isOwner || isUnitOwner },
	});

	return permix;
}

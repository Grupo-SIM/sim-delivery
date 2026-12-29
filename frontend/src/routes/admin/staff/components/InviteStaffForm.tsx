import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { CollapsibleFormSection } from "@/components/ui/CollapsibleFormSection";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { Input } from "@/components/ui/input";
import { Label, RequiredMark } from "@/components/ui/label";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { getStaffQueryKey, useGetUnits, usePostStaff } from "@/lib/api";
import { showToast, useAuthStore } from "@/stores";
import { StaffUnitSelector } from "./StaffUnitSelector";

type Role = "owner" | "unitOwner" | "manager" | "attendant" | "kitchen" | "courier";

export function InviteStaffForm() {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const currentUserRole = useAuthStore(state => state.role);
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [role, setRole] = useState<Role>("attendant");
	const [unitIds, setUnitIds] = useState<string[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [localName, setLocalName, flushName] = useDebouncedInput(name, setName);
	const [localEmail, setLocalEmail, flushEmail] = useDebouncedInput(email, setEmail);
	const [localPassword, setLocalPassword, flushPassword] = useDebouncedInput(password, setPassword);
	const unitsQuery = useGetUnits();

	const { isPending, mutate } = usePostStaff();

	const roleOptions = [
		...(currentUserRole === "owner" || currentUserRole === "superAdmin"
			? [{ label: t("admin.staff.roles.owner"), value: "owner" }]
			: []),
		{ label: t("admin.staff.roles.manager"), value: "manager" },
		{ label: t("admin.staff.roles.attendant"), value: "attendant" },
		{ label: t("admin.staff.roles.kitchen"), value: "kitchen" },
		{ label: t("admin.staff.roles.courier"), value: "courier" },
	];
	const hasData = useMemo(
		() => !!localName || !!localEmail || !!localPassword || role !== "attendant" || unitIds.length > 0,
		[localName, localEmail, localPassword, role, unitIds],
	);
	// Owner is a single option: no units picked = company owner, units picked = unit owner.
	const isOwnerChoice = role === "owner";
	const needsUnits = !isOwnerChoice;
	const availableUnits = unitsQuery.data ?? [];
	// Single-unit scope (e.g. a manager of one unit): no picker, that unit is implied.
	const impliedUnitId = !isOwnerChoice && availableUnits.length === 1 ? availableUnits[0]?.id : undefined;
	const effectiveUnitIds = impliedUnitId ? [impliedUnitId] : unitIds;
	const submitRole: Role = isOwnerChoice && unitIds.length > 0 ? "unitOwner" : role;

	return (
		<form
			className="group space-y-4 rounded-lg border border-border bg-card p-4 text-card-foreground"
			onSubmit={event => {
				event.preventDefault();
				flushName();
				flushEmail();
				flushPassword();
				setError(null);
				mutate(
					{
						data: {
							email: localEmail,
							name: localName,
							...(localPassword ? { password: localPassword } : {}),
							role: submitRole,
							...(submitRole !== "owner" ? { unitIds: effectiveUnitIds } : {}),
						},
					},
					{
						onError: caught =>
							setError(
								caught.status === 409 ? t("admin.staff.invite.emailTaken") : t("admin.staff.invite.error"),
							),
						onSuccess: async () => {
							setName("");
							setEmail("");
							setPassword("");
							setRole("attendant");
							setUnitIds([]);
							await queryClient.invalidateQueries({ queryKey: getStaffQueryKey() });
							showToast(t("admin.staff.invite.emailSent"), "positive");
						},
					},
				);
			}}
		>
			<div className="grid gap-4 sm:grid-cols-2">
				<Label>
					<span>
						{t("admin.staff.invite.name")} <RequiredMark />
					</span>
					<Input
						onChange={event => setLocalName(event.currentTarget.value)}
						placeholder={t("admin.staff.invite.namePlaceholder")}
						required
						value={localName}
					/>
				</Label>
				<CollapsibleFormSection expanded={hasData} visibleFrom="sm">
					<Label>
						<span>
							{t("admin.staff.invite.email")} <RequiredMark />
						</span>
						<Input
							onChange={event => setLocalEmail(event.currentTarget.value)}
							placeholder={t("admin.staff.invite.emailPlaceholder")}
							required
							type="email"
							value={localEmail}
						/>
					</Label>
				</CollapsibleFormSection>
			</div>
			<CollapsibleFormSection expanded={hasData}>
				<div className="flex flex-col gap-1.5">
					<span className="font-medium text-sm">{t("admin.staff.invite.role")}</span>
					<CustomSelect
						ariaLabel={t("admin.staff.invite.role")}
						onChange={value => {
							setRole(value as Role);
							setUnitIds([]);
						}}
						options={roleOptions}
						value={role}
					/>
				</div>

				<Label>
					<span>{t("admin.staff.invite.password")}</span>
					<Input
						autoComplete="new-password"
						minLength={6}
						name="password"
						onChange={event => setLocalPassword(event.currentTarget.value)}
						placeholder={t("admin.staff.invite.passwordPlaceholder")}
						type="password"
						value={localPassword}
					/>
					<span className="text-muted-foreground text-xs">{t("admin.staff.invite.passwordHint")}</span>
				</Label>

				{!impliedUnitId && (
					<fieldset className="space-y-2">
						<legend className="font-medium text-sm">{t("admin.staff.invite.units")}</legend>
						{isOwnerChoice && (
							<p className="text-muted-foreground text-xs">{t("admin.staff.invite.unitsOwnerHint")}</p>
						)}
						{unitsQuery.isPending ? (
							<div className="mt-2 h-11 animate-pulse rounded-md bg-muted" />
						) : (
							<StaffUnitSelector
								idPrefix="invite-staff-unit"
								onChange={setUnitIds}
								unitIds={unitIds}
								units={unitsQuery.data ?? []}
							/>
						)}
					</fieldset>
				)}
			</CollapsibleFormSection>
			<div>
				<Button
					disabled={
						isPending ||
						unitsQuery.isPending ||
						!name ||
						!email ||
						(needsUnits && effectiveUnitIds.length === 0)
					}
					type="submit"
				>
					{isPending ? t("admin.staff.invite.submitting") : t("admin.staff.invite.submit")}
				</Button>
				{error && <p className="mt-2 text-destructive text-xs">{error}</p>}
			</div>
		</form>
	);
}

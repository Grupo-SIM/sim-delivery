import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LuCircleOff, LuPencil, LuPower, LuTrash2 } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { Modal } from "@/components/ui/Modal";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import {
	type GetCategories200,
	type GetCoupons200,
	type GetProducts200,
	type GetUnits200,
	getCouponsQueryKey,
	useDeleteCouponsByCouponId,
	usePatchCouponsByCouponId,
} from "@/lib/api";
import { canAccessAllUnits } from "@/lib/staff-guard";
import { showAlert, showToast, useAuthStore } from "@/stores";
import { CouponFormFields } from "./CouponFormFields";
import { type CouponFormState, dateTimeToDate, dateTimeToDigits } from "./types";

interface CouponRowProps {
	categories: GetCategories200 | undefined;
	coupon: GetCoupons200[number];
	products: GetProducts200 | undefined;
	units: GetUnits200 | undefined;
}

function couponToForm(coupon: GetCoupons200[number]): CouponFormState {
	return {
		categoryIds: coupon.categoryIds,
		code: coupon.code,
		expiresAt: dateTimeToDigits(coupon.expiresAt),
		maxUses: coupon.maxUses === null ? null : Number(coupon.maxUses),
		maxUsesPerCustomer: coupon.maxUsesPerCustomer === null ? null : Number(coupon.maxUsesPerCustomer),
		minOrderCents: Number(coupon.minOrderCents),
		productIds: coupon.productIds,
		type: coupon.type as CouponFormState["type"],
		unitId: coupon.unitId,
		value: Number(coupon.value),
	};
}

export function CouponRow({ categories, coupon, products, units }: CouponRowProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const role = useAuthStore(state => state.role);
	const canChooseAllUnits = canAccessAllUnits(role);
	const [editing, setEditing] = useState(false);
	const [form, setForm] = useState(() => couponToForm(coupon));
	const [localCode, setLocalCode, flushCode] = useDebouncedInput(form.code, code =>
		setForm(prev => ({ ...prev, code })),
	);
	const update = usePatchCouponsByCouponId();
	const remove = useDeleteCouponsByCouponId();

	function invalidate() {
		return queryClient.invalidateQueries({ queryKey: getCouponsQueryKey() });
	}

	function cancel() {
		setForm(couponToForm(coupon));
		setEditing(false);
	}

	function save() {
		flushCode();
		try {
			update.mutate(
				{
					couponId: coupon.id,
					data: {
						categoryIds: form.categoryIds,
						code: localCode.trim(),
						expiresAt: dateTimeToDate(form.expiresAt),
						maxUses: form.maxUses,
						maxUsesPerCustomer: form.maxUsesPerCustomer,
						minOrderCents: form.minOrderCents,
						productIds: form.productIds,
						type: form.type,
						unitId: form.unitId,
						value: form.value,
					},
				},
				{
					onError: () => showToast(t("admin.coupons.edit.error"), "negative"),
					onSuccess: async () => {
						setEditing(false);
						await invalidate();
						showToast(t("admin.coupons.edit.success"), "positive");
					},
				},
			);
		} catch {
			showToast(t("admin.coupons.create.dateError"), "negative");
		}
	}

	function del() {
		remove.mutate(
			{ couponId: coupon.id },
			{
				onError: () => void showAlert(t("admin.coupons.row.deleteError")),
				onSuccess: () => {
					void invalidate();
					showToast(t("admin.coupons.row.deleteSuccess"), "positive");
				},
			},
		);
	}

	function toggleActive() {
		update.mutate(
			{ couponId: coupon.id, data: { active: !coupon.active } },
			{
				onError: () => showToast(t("admin.coupons.edit.error"), "negative"),
				onSuccess: () => {
					void invalidate();
					showToast(coupon.active ? "Cupom desativado" : "Cupom ativado", "positive");
				},
			},
		);
	}

	const unit = units?.find(item => item.id === coupon.unitId);
	const canManage = canChooseAllUnits || (coupon.unitId !== null && Boolean(unit));
	const scopeNames = [
		...(categories ?? [])
			.filter(category => coupon.categoryIds.includes(category.id))
			.map(category => category.name),
		...(products ?? [])
			.filter(product => coupon.productIds.includes(product.id))
			.map(product => product.title),
	];
	const expiresAt = coupon.expiresAt
		? new Date(coupon.expiresAt).toLocaleString("pt-BR")
		: t("admin.coupons.row.never");
	const value =
		coupon.type === "fixed"
			? `R$ ${(Number(coupon.value) / 100).toFixed(2).replace(".", ",")}`
			: `${coupon.value}%`;

	return (
		<>
			<tr className="border-border/60 border-b last:border-0">
				<td className="px-4 py-3 font-medium font-mono">
					<div>
						{coupon.code} {!coupon.active && <span className="ml-2 text-destructive text-xs">Inativo</span>}
					</div>
					{coupon.maxUsesPerCustomer !== null && (
						<div className="font-normal font-sans text-muted-foreground text-xs">
							{t("admin.coupons.row.perCustomer", { count: Number(coupon.maxUsesPerCustomer) })}
						</div>
					)}
				</td>
				<td className="px-4 py-3">
					{coupon.type === "fixed" ? t("admin.coupons.types.fixed") : t("admin.coupons.types.percent")}
				</td>
				<td className="px-4 py-3">{value}</td>
				<td className="px-4 py-3">
					<div>{unit?.name ?? t("admin.coupons.row.allUnits")}</div>
					<div className="text-muted-foreground text-xs">
						{t("admin.coupons.row.scope", {
							names: scopeNames.length ? scopeNames.join(", ") : t("admin.coupons.row.scopeAll"),
						})}
					</div>
				</td>
				<td className="px-4 py-3">{expiresAt}</td>
				<td className="w-52 px-4 py-3 text-right">
					{canManage && (
						<div className="flex justify-end gap-2">
							<Button onClick={() => setEditing(true)} size="sm" type="button" variant="outline">
								<LuPencil className="size-4" />
								{t("admin.coupons.edit.action")}
							</Button>
							<Button
								disabled={update.isPending}
								onClick={toggleActive}
								size="sm"
								type="button"
								variant="outline"
							>
								{coupon.active ? <LuCircleOff className="size-4" /> : <LuPower className="size-4" />}
								{coupon.active ? "Desativar" : "Ativar"}
							</Button>
							<ConfirmActionButton
								confirmation={t("admin.coupons.row.deleteConfirm", { code: coupon.code })}
								confirmLabel={t("admin.coupons.row.delete")}
								disabled={remove.isPending}
								idleIcon={<LuTrash2 className="size-4" />}
								onConfirm={del}
								size="sm"
								type="button"
								variant="outline"
							>
								{t("admin.coupons.row.delete")}
							</ConfirmActionButton>
						</div>
					)}
				</td>
			</tr>
			<Modal
				isOpen={editing}
				maxWidth="760px"
				onClose={cancel}
				title={t("admin.coupons.edit.action")}
				urlKey="coupon-edit"
				urlState={coupon.id}
			>
				<div className="space-y-4">
					<CouponFormFields
						canChooseAllUnits={canChooseAllUnits}
						categories={categories}
						code={localCode}
						onChange={next => setForm(prev => ({ ...prev, ...next }))}
						onCodeBlur={flushCode}
						onCodeChange={setLocalCode}
						products={products}
						units={units}
						value={form}
					/>
					<ModalFooter className="gap-2">
						<Button disabled={update.isPending} onClick={cancel} type="button" variant="outline">
							{t("admin.coupons.edit.cancel")}
						</Button>
						<Button
							disabled={update.isPending || !localCode.trim() || form.value <= 0}
							onClick={save}
							type="button"
						>
							{update.isPending ? t("admin.coupons.edit.saving") : t("admin.coupons.edit.save")}
						</Button>
					</ModalFooter>
				</div>
			</Modal>
		</>
	);
}

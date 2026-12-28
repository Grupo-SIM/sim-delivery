import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LuSave, LuTrash2 } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { TextField } from "@/components/ui/TextField";
import { getUnitsQueryKey, usePatchUnitsByUnitId } from "@/lib/api";
import { showToast } from "@/stores";

interface UnitMetaCapiTokenFieldProps {
	hasMetaCapiToken: boolean;
	unitId: string;
}

export function UnitMetaCapiTokenField({ hasMetaCapiToken, unitId }: UnitMetaCapiTokenFieldProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const update = usePatchUnitsByUnitId();
	const [token, setToken] = useState("");
	const [configured, setConfigured] = useState(hasMetaCapiToken);

	function saveToken(value: string) {
		update.mutate(
			{ data: { metaCapiToken: value }, unitId },
			{
				onError: () => showToast(t("admin.branding.metaCapiTokenError"), "negative"),
				onSuccess: async () => {
					setToken("");
					setConfigured(Boolean(value));
					await queryClient.invalidateQueries({ queryKey: getUnitsQueryKey() });
					showToast(
						t(value ? "admin.branding.metaCapiTokenSaved" : "admin.branding.metaCapiTokenRemoved"),
						"positive",
					);
				},
			},
		);
	}

	return (
		<div className="space-y-3 rounded-md border p-4">
			<p className="text-muted-foreground text-sm" role="status">
				{t(configured ? "admin.branding.metaCapiTokenConfigured" : "admin.branding.metaCapiTokenMissing")}
			</p>
			<TextField
				autoComplete="new-password"
				disabled={update.isPending}
				label={t("admin.branding.metaCapiToken")}
				maxLength={4096}
				name="unitMetaCapiToken"
				onValueChange={setToken}
				placeholder={t("admin.branding.metaCapiTokenPlaceholder")}
				type="password"
				value={token}
			/>
			<p className="text-muted-foreground text-xs">{t("admin.branding.metaCapiTokenHelp")}</p>
			<div className="flex flex-wrap gap-2">
				<Button
					disabled={update.isPending || !token.trim()}
					onClick={() => saveToken(token.trim())}
					type="button"
				>
					<LuSave className="size-4" />
					{t("admin.branding.metaCapiTokenSave")}
				</Button>
				{configured && (
					<ConfirmActionButton
						confirmation={t("admin.branding.metaCapiTokenRemoveConfirm")}
						confirmLabel={t("admin.branding.metaCapiTokenRemoveConfirmLabel")}
						disabled={update.isPending}
						idleIcon={<LuTrash2 className="size-4" />}
						onConfirm={() => saveToken("")}
						type="button"
						variant="outline"
					>
						{t("admin.branding.metaCapiTokenRemove")}
					</ConfirmActionButton>
				)}
			</div>
		</div>
	);
}

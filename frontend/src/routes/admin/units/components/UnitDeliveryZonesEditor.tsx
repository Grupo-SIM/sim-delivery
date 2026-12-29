import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/Modal";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { NumericInput } from "@/components/ui/NumericInput";
import { Skeleton } from "@/components/ui/Skeleton";
import {
	type GetUnits200,
	getUnitsByUnitIdDeliveryZonesQueryKey,
	getUnitsByUnitIdNeighborhoodsQueryKey,
	getUnitsQueryKey,
	useGetNeighborhoods,
	useGetUnitsByUnitIdDeliveryZones,
	useGetUnitsByUnitIdNeighborhoods,
	usePatchUnitsByUnitId,
	usePutUnitsByUnitIdDeliveryZones,
	usePutUnitsByUnitIdNeighborhoods,
} from "@/lib/api";
import { showAlert, showToast } from "@/stores";
import { DeliveryFeeRow } from "./DeliveryFeeRow";
import { ModeToggle } from "./ModeToggle";
import { type NeighborhoodFeeEntry, UnitNeighborhoodFees } from "./UnitNeighborhoodFees";

type Unit = GetUnits200[number];
type DeliveryMethod = "delivery" | "pickup";
const METHODS: DeliveryMethod[] = ["delivery", "pickup"];

interface ZoneRow {
	radiusKm: number;
	feeReais: number;
	etaMinMinutes: number | null;
	etaMaxMinutes: number | null;
}

const emptyRow: ZoneRow = { etaMaxMinutes: null, etaMinMinutes: null, feeReais: 0, radiusKm: 0 };

interface UnitDeliveryZonesEditorProps {
	onClose: () => void;
	unit: Unit | null;
}

export function UnitDeliveryZonesEditor({ onClose, unit }: UnitDeliveryZonesEditorProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const unitId = unit?.id ?? null;
	const { data, isPending } = useGetUnitsByUnitIdDeliveryZones(unitId ?? undefined);
	const { data: allNeighborhoods, isPending: isCatalogPending } = useGetNeighborhoods();
	// The catalog is global; a unit can only serve neighborhoods of its own city.
	const catalog = allNeighborhoods?.filter(item => item.city === unit?.city && item.state === unit?.state);
	const { data: unitNeighborhoods, isPending: isUnitNeighborhoodsPending } = useGetUnitsByUnitIdNeighborhoods(
		unitId ?? undefined,
	);
	const { isPending: isSavingZones, mutateAsync: saveZones } = usePutUnitsByUnitIdDeliveryZones();
	const { isPending: isSavingNeighborhoods, mutateAsync: saveNeighborhoods } =
		usePutUnitsByUnitIdNeighborhoods();
	const { isPending: isSavingUnit, mutateAsync: saveUnit } = usePatchUnitsByUnitId();
	const isSaving = isSavingZones || isSavingNeighborhoods || isSavingUnit;
	const [neighborhoodMode, setNeighborhoodMode] = useState(false);
	const [includedEntries, setIncludedEntries] = useState<NeighborhoodFeeEntry[]>([]);
	const [excludedIds, setExcludedIds] = useState<string[]>([]);
	const [rows, setRows] = useState<ZoneRow[]>([]);
	const [methods, setMethods] = useState<DeliveryMethod[]>([]);
	const [feeReais, setFeeReais] = useState(0);
	const [feeFallbackEnabled, setFeeFallbackEnabled] = useState(true);
	const [defaultEtaMin, setDefaultEtaMin] = useState<number | null>(null);
	const [defaultEtaMax, setDefaultEtaMax] = useState<number | null>(null);

	useEffect(() => {
		if (!data) {
			return;
		}
		setRows(
			data.map(zone => ({
				etaMaxMinutes: zone.etaMaxMinutes != null ? Number(zone.etaMaxMinutes) : null,
				etaMinMinutes: zone.etaMinMinutes != null ? Number(zone.etaMinMinutes) : null,
				feeReais: Number(zone.fee) / 100,
				radiusKm: Number(zone.radiusKm),
			})),
		);
	}, [data]);

	useEffect(() => {
		if (!unitNeighborhoods) {
			return;
		}
		setIncludedEntries(
			unitNeighborhoods
				.filter(row => !row.excluded)
				.map(row => ({
					etaMaxMinutes: row.etaMaxMinutes != null ? Number(row.etaMaxMinutes) : null,
					etaMinMinutes: row.etaMinMinutes != null ? Number(row.etaMinMinutes) : null,
					feeReais: Number(row.fee) / 100,
					neighborhoodId: row.neighborhoodId,
				})),
		);
		setExcludedIds(unitNeighborhoods.filter(row => row.excluded).map(row => row.neighborhoodId));
	}, [unitNeighborhoods]);

	useEffect(() => {
		if (!unit) {
			return;
		}
		setNeighborhoodMode(unit.neighborhoodDeliveryEnabled);
		setMethods(METHODS.filter(method => unit.deliveryMethods.includes(method)));
		setFeeReais(Number(unit.deliveryFee) / 100);
		setFeeFallbackEnabled(unit.deliveryFeeFallbackEnabled);
		setDefaultEtaMin(unit.deliveryEtaMinMinutes != null ? Number(unit.deliveryEtaMinMinutes) : null);
		setDefaultEtaMax(unit.deliveryEtaMaxMinutes != null ? Number(unit.deliveryEtaMaxMinutes) : null);
	}, [unit]);

	function toggleMethod(method: DeliveryMethod, checked: boolean) {
		setMethods(prev => (checked ? [...new Set([...prev, method])] : prev.filter(m => m !== method)));
	}

	function update(index: number, patch: Partial<ZoneRow>) {
		setRows(prev => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
	}

	function addRow() {
		setRows(prev => [...prev, { ...emptyRow }]);
	}

	function removeRow(index: number) {
		setRows(prev => prev.filter((_, i) => i !== index));
	}

	async function save() {
		if (!unitId) {
			return;
		}
		try {
			await Promise.all([
				neighborhoodMode
					? saveNeighborhoods({
							data: {
								neighborhoods: [
									...includedEntries
										.filter(entry => catalog?.some(item => item.id === entry.neighborhoodId))
										.map(entry => ({
											etaMaxMinutes: entry.etaMaxMinutes,
											etaMinMinutes: entry.etaMinMinutes,
											fee: Math.round(entry.feeReais * 100),
											neighborhoodId: entry.neighborhoodId,
										})),
									...excludedIds
										.filter(id => catalog?.some(item => item.id === id))
										.map(neighborhoodId => ({ excluded: true, fee: 0, neighborhoodId })),
								],
							},
							unitId,
						})
					: saveZones({
							data: {
								zones: rows.map(row => ({
									etaMaxMinutes: row.etaMaxMinutes,
									etaMinMinutes: row.etaMinMinutes,
									fee: Math.round(row.feeReais * 100),
									radiusKm: row.radiusKm,
								})),
							},
							unitId,
						}),
				saveUnit({
					data: {
						deliveryEtaMaxMinutes: defaultEtaMax,
						deliveryEtaMinMinutes: defaultEtaMin,
						deliveryFee: Math.round(feeReais * 100),
						deliveryFeeFallbackEnabled: feeFallbackEnabled,
						deliveryMethods: methods,
						neighborhoodDeliveryEnabled: neighborhoodMode,
					},
					unitId,
				}),
			]);
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: getUnitsByUnitIdDeliveryZonesQueryKey(unitId) }),
				queryClient.invalidateQueries({ queryKey: getUnitsByUnitIdNeighborhoodsQueryKey(unitId) }),
				queryClient.invalidateQueries({ queryKey: getUnitsQueryKey() }),
			]);
			showToast(t("admin.units.deliveryZones.saved"), "positive");
			onClose();
		} catch {
			void showAlert(t("admin.units.deliveryZones.error"));
		}
	}

	return (
		<Modal
			isOpen={unitId !== null}
			onClose={onClose}
			title={t("admin.units.deliveryZones.title")}
			urlKey="unit-delivery-zones"
			urlState={unitId ?? undefined}
		>
			{isPending || isCatalogPending || isUnitNeighborhoodsPending ? (
				<Skeleton className="h-64 w-full" />
			) : (
				<div className="space-y-4">
					<p className="text-muted-foreground text-sm">{t("admin.units.deliveryZones.description")}</p>

					<div className="space-y-2">
						<span className="font-medium text-sm">{t("admin.units.config.deliveryMethods")}</span>
						<div className="flex gap-4">
							{METHODS.map(method => (
								<label className="flex items-center gap-2 text-sm" key={method}>
									<input
										checked={methods.includes(method)}
										onChange={event => toggleMethod(method, event.currentTarget.checked)}
										type="checkbox"
									/>
									{t(`admin.units.config.method.${method}`)}
								</label>
							))}
						</div>
					</div>

					<div className="space-y-2">
						<span className="font-medium text-sm">{t("admin.units.config.deliveryFee")}</span>
						<NumericInput
							aria-label={t("admin.units.config.deliveryFee")}
							decimalScale={2}
							decimalSeparator=","
							onValueChange={({ floatValue }) => setFeeReais(floatValue ?? 0)}
							placeholder="R$ 10,00"
							prefix="R$ "
							thousandSeparator="."
							value={feeReais}
						/>
						<label className="flex items-center gap-2 text-muted-foreground text-xs">
							<input
								checked={feeFallbackEnabled}
								onChange={event => setFeeFallbackEnabled(event.currentTarget.checked)}
								type="checkbox"
							/>
							{t("admin.units.config.deliveryFeeFallback")}
						</label>
					</div>

					<div className="space-y-2">
						<span className="font-medium text-sm">{t("admin.units.deliveryZones.defaultEta")}</span>
						<div className="flex items-center gap-2">
							<NumericInput
								aria-label={t("admin.units.deliveryZones.etaMin")}
								className="w-24"
								decimalScale={0}
								onValueChange={({ floatValue }) => setDefaultEtaMin(floatValue ?? null)}
								placeholder="30"
								suffix=" min"
								value={defaultEtaMin}
							/>
							<span className="text-muted-foreground text-sm">–</span>
							<NumericInput
								aria-label={t("admin.units.deliveryZones.etaMax")}
								className="w-24"
								decimalScale={0}
								onValueChange={({ floatValue }) => setDefaultEtaMax(floatValue ?? null)}
								placeholder="45"
								suffix=" min"
								value={defaultEtaMax}
							/>
						</div>
						<p className="text-muted-foreground text-xs">{t("admin.units.deliveryZones.defaultEtaHint")}</p>
					</div>

					<div className="space-y-2">
						<span className="font-medium text-sm">{t("admin.units.deliveryZones.mode")}</span>
						<ModeToggle
							onChange={value => setNeighborhoodMode(value === "neighborhood")}
							options={[
								{ label: t("admin.units.deliveryZones.modeRadius"), value: "radius" },
								{ label: t("admin.units.deliveryZones.modeNeighborhood"), value: "neighborhood" },
							]}
							value={neighborhoodMode ? "neighborhood" : "radius"}
						/>
					</div>

					{neighborhoodMode && (
						<UnitNeighborhoodFees
							city={unit?.city ?? null}
							entries={includedEntries}
							excludedIds={excludedIds}
							neighborhoods={catalog ?? []}
							onEntriesChange={setIncludedEntries}
							onExcludedChange={setExcludedIds}
							state={unit?.state ?? null}
						/>
					)}

					<div className="space-y-3" hidden={neighborhoodMode}>
						{rows.map((row, index) => (
							<DeliveryFeeRow
								etaMaxMinutes={row.etaMaxMinutes}
								etaMinMinutes={row.etaMinMinutes}
								feeReais={row.feeReais}
								key={index}
								leading={
									<div className="space-y-1">
										<span className="text-muted-foreground text-xs">
											{t("admin.units.deliveryZones.radiusKm")}
										</span>
										<NumericInput
											aria-label={t("admin.units.deliveryZones.radiusKm")}
											className="w-24"
											decimalScale={1}
											decimalSeparator=","
											onValueChange={({ floatValue }) => update(index, { radiusKm: floatValue ?? 0 })}
											placeholder="3,0"
											suffix=" km"
											value={row.radiusKm}
										/>
									</div>
								}
								onChange={patch => update(index, patch)}
								onRemove={() => removeRow(index)}
							/>
						))}
					</div>

					<Button hidden={neighborhoodMode} onClick={addRow} size="sm" type="button" variant="outline">
						{t("admin.units.deliveryZones.add")}
					</Button>

					<ModalFooter className="gap-2">
						<Button onClick={onClose} type="button" variant="outline">
							{t("admin.units.deliveryZones.cancel")}
						</Button>
						<Button disabled={isSaving} onClick={save} type="button">
							{isSaving ? t("admin.units.deliveryZones.saving") : t("admin.units.deliveryZones.save")}
						</Button>
					</ModalFooter>
				</div>
			)}
		</Modal>
	);
}

import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { LuPlus, LuRadar } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/TextField";
import { networkPrinterId, parseNetworkAddress, scanNetworkPrinters } from "@/lib/native-printer";
import { showToast, useAutoPrintStore } from "@/stores";

/** Desktop-only: adds network (IP) printers by typing the address or by scanning the local network. */
export function NetworkPrinterControls() {
	const { t } = useTranslation();
	const { addNetworkPrinters, networkPrinters } = useAutoPrintStore();
	const [address, setAddress] = useState("");
	const scan = useMutation({
		mutationFn: () => scanNetworkPrinters(),
		onError: () => showToast(t("admin.orders.autoPrint.network.scanError"), "negative"),
		onSuccess: hosts => {
			const ids = hosts.map(host => networkPrinterId(host));
			const added = ids.filter(id => !networkPrinters.includes(id)).length;
			addNetworkPrinters(ids);
			showToast(
				t(added > 0 ? "admin.orders.autoPrint.network.scanDone" : "admin.orders.autoPrint.network.scanNone", { count: added }),
				added > 0 ? "positive" : "info",
			);
		},
	});

	function handleAdd(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const parsed = parseNetworkAddress(address);
		if (!parsed) {
			showToast(t("admin.orders.autoPrint.network.invalid"), "negative");
			return;
		}
		addNetworkPrinters([networkPrinterId(parsed.host, parsed.port)]);
		setAddress("");
		showToast(t("admin.orders.autoPrint.network.added"), "positive");
	}

	return (
		<div className="flex flex-wrap items-end gap-3">
			<form onSubmit={handleAdd}>
				<TextField
					autoComplete="off"
					endAdornment={
						<Button disabled={!address.trim()} size="sm" type="submit" variant="outline">
							<LuPlus aria-hidden className="size-4" />
							{t("admin.orders.autoPrint.network.add")}
						</Button>
					}
					label={t("admin.orders.autoPrint.network.address")}
					name="networkPrinterAddress"
					onValueChange={setAddress}
					placeholder="192.168.0.50 ou 192.168.0.50:9100"
					value={address}
				/>
			</form>
			<Button disabled={scan.isPending} onClick={() => scan.mutate()} type="button" variant="outline">
				<LuRadar aria-hidden className="size-4" />
				{scan.isPending ? t("admin.orders.autoPrint.network.scanning") : t("admin.orders.autoPrint.network.scan")}
			</Button>
		</div>
	);
}

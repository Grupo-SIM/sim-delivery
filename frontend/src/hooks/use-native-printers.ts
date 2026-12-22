import { useQuery } from "@tanstack/react-query";
import { canPrintNatively, listNativePrinters, type NativePrinter, networkPrinterLabel } from "@/lib/native-printer";
import { useAutoPrintStore } from "@/stores";

/** OS printers plus the network printers saved on this device, as one list. */
export function useNativePrinters() {
	const networkPrinters = useAutoPrintStore(state => state.networkPrinters);
	const query = useQuery({ enabled: canPrintNatively(), queryFn: listNativePrinters, queryKey: ["native-printers"] });
	const printers: NativePrinter[] = [
		...(query.data ?? []),
		...networkPrinters.map(id => ({ isDefault: false, label: networkPrinterLabel(id), name: id })),
	];
	return { isSuccess: query.isSuccess, printers };
}

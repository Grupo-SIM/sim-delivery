import { useQueryClient } from "@tanstack/react-query";
import { closeActiveModalHistory } from "@/hooks/use-modal-history";
import { type GetOrders200, getOrdersQueryKey, usePatchOrdersByOrderIdStatus } from "@/lib/api";
import { showAlert, showToast } from "@/stores";

export function useUpdateEstimate(order: GetOrders200[number]) {
	const queryClient = useQueryClient();
	const patchStatus = usePatchOrdersByOrderIdStatus();

	function updateEstimate(minutes?: number) {
		if (order.status !== "em_preparo") return;

		patchStatus.mutate(
			{ data: { estimatedMinutes: minutes, status: order.status }, orderId: order.id },
			{
				onError: () =>
					void showAlert("Não foi possível atualizar a previsão agora. Atualize a página e tente novamente."),
				onSuccess: () => {
					void queryClient.invalidateQueries({ queryKey: getOrdersQueryKey() });
					showToast(minutes === undefined ? "Previsão removida." : "Previsão atualizada.", "positive");
					closeActiveModalHistory();
				},
			},
		);
	}

	return { isPending: patchStatus.isPending, updateEstimate };
}

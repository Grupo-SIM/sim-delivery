import { useTranslation } from "react-i18next";
import { type PostCustomersMe200, usePatchCustomersMe } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { slug } from "@/lib/variant";
import { mapSessionUser, showAlert, useAuthStore } from "@/stores";

/** Saves the buyer's name, CPF and phone that a charge requires, then refreshes the session user. */
export function useSavePaymentIdentity(onSaved: (customer: PostCustomersMe200) => void) {
	const { t } = useTranslation();
	const setUser = useAuthStore(state => state.setUser);
	const { mutateAsync: updateCustomer, isPending: isSavingIdentity } = usePatchCustomersMe();

	async function saveIdentity(value: { cpf: string; name: string; phone: string }) {
		try {
			const { error } = await authClient.updateUser({ name: value.name });
			if (error) throw error;
			onSaved(await updateCustomer({ data: { cpf: value.cpf, phone: value.phone, slug: slug ?? "" } }));
			const session = await authClient.getSession({ query: { disableCookieCache: true } });
			if (session.data?.user) setUser(mapSessionUser(session.data.user));
		} catch {
			void showAlert(t("store.checkout.payment.identity.error"));
		}
	}

	return { isSavingIdentity, saveIdentity };
}

import { t } from "elysia";
import { __nullable__ } from "sql/typebox";

export const UpdateWithdrawalSettingsBody = t.Object({
	cnpjSource: t.Union([t.Literal("UNIT"), t.Literal("COMPANY")]),
	cnpj: t.Optional(t.Union([t.String({ pattern: "^([0-9]{11}|[0-9]{14})$" }), t.Null()])),
	minimumCents: t.Union([t.Integer({ minimum: 1 }), t.Null()]),
	pixKey: t.Optional(t.String()),
});

export const WithdrawalSettingsReturn = t.Object({
	cnpj: __nullable__(t.String()),
	cnpjSource: t.Union([t.Literal("UNIT"), t.Literal("COMPANY")]),
	minimumCents: __nullable__(t.Integer()),
	pixKey: __nullable__(t.String()),
	simpayMerchantId: __nullable__(t.String()),
});

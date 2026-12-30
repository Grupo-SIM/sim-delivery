import { createHmac, timingSafeEqual } from "node:crypto";
import { Value } from "@sinclair/typebox/value";
import Elysia, { t } from "elysia";
import { UserErrors } from "@/modules/users/errors";
import { CompanyScopeGuard } from "@/modules/users/guards";
import { DomainError } from "@/shared/errors";
import { GlobalPlugin } from "@/shared/infra/elysia/global";
import { simpay } from "@/shared/infra/simpay";
import {
	RequestWithdrawalBody,
	WithdrawalListQuery,
	WithdrawalListReturn,
	WithdrawalQuoteBody,
	WithdrawalQuoteReturn,
	WithdrawalReturn,
	WithdrawalSummaryReturn,
	WithdrawalWalletQuery,
	WithdrawalWebhookBody,
} from "../dtos";
import { WithdrawalErrors } from "../errors";
import { WithdrawalService } from "../service";

/** Unit owners only see and withdraw from their own units. */
const unitScope = (scope: { role: string; unitIds: string[] }) =>
	scope.role === "unitOwner" ? scope.unitIds : undefined;

export const WithdrawalController = new Elysia({ prefix: "/finance" })
	.use(GlobalPlugin)
	.decorate(({ prisma }) => ({ withdrawals: new WithdrawalService(prisma, simpay) }))
	.get(
		"/wallet",
		async ({ query, request, withdrawals }) => {
			const scope = await CompanyScopeGuard.execute(request.headers);
			CompanyScopeGuard.authorize(scope, "withdrawals", "read");
			if (!scope.companyId) throw new DomainError(WithdrawalErrors.WITHDRAWAL_MERCHANT_NOT_CONFIGURED);
			if (query.unitId) CompanyScopeGuard.authorizeUnit(scope, query.unitId);
			return withdrawals.summary(scope.companyId, unitScope(scope), query.unitId);
		},
		{ query: WithdrawalWalletQuery, response: WithdrawalSummaryReturn },
	)
	.post(
		"/withdrawals/quote",
		async ({ body, request, withdrawals }) => {
			const scope = await CompanyScopeGuard.execute(request.headers);
			CompanyScopeGuard.authorize(scope, "withdrawals", "request");
			if (!scope.companyId) throw new DomainError(WithdrawalErrors.WITHDRAWAL_MERCHANT_NOT_CONFIGURED);
			return withdrawals.quote(scope.companyId, body.grossAmountCents);
		},
		{ body: WithdrawalQuoteBody, response: WithdrawalQuoteReturn },
	)
	.post(
		"/withdrawals",
		async ({ body, request, withdrawals }) => {
			const scope = await CompanyScopeGuard.execute(request.headers);
			CompanyScopeGuard.authorize(scope, "withdrawals", "request");
			if (!scope.companyId) throw new DomainError(WithdrawalErrors.WITHDRAWAL_MERCHANT_NOT_CONFIGURED);
			const scopeUnitIds = unitScope(scope);
			if (scopeUnitIds && (!body.unitId || !scopeUnitIds.includes(body.unitId)))
				throw new DomainError(UserErrors.FORBIDDEN);
			return withdrawals.request(scope.companyId, scope.userId, body.grossAmountCents, body.unitId ?? null);
		},
		{ body: RequestWithdrawalBody, response: WithdrawalReturn },
	)
	.get(
		"/withdrawals",
		async ({ query, request, withdrawals }) => {
			const scope = await CompanyScopeGuard.execute(request.headers);
			CompanyScopeGuard.authorize(scope, "withdrawals", "read");
			if (!scope.companyId) throw new DomainError(WithdrawalErrors.WITHDRAWAL_MERCHANT_NOT_CONFIGURED);
			if (query.unitId) CompanyScopeGuard.authorizeUnit(scope, query.unitId);
			return withdrawals.list(
				scope.companyId,
				query.page ?? 1,
				query.pageSize ?? 10,
				unitScope(scope),
				query.unitId,
			);
		},
		{ query: WithdrawalListQuery, response: WithdrawalListReturn },
	)
	.get(
		"/withdrawals/:withdrawalId",
		async ({ params, request, withdrawals }) => {
			const scope = await CompanyScopeGuard.execute(request.headers);
			CompanyScopeGuard.authorize(scope, "withdrawals", "read");
			if (!scope.companyId) throw new DomainError(WithdrawalErrors.WITHDRAWAL_MERCHANT_NOT_CONFIGURED);
			return withdrawals.get(scope.companyId, params.withdrawalId, unitScope(scope));
		},
		{ response: WithdrawalReturn },
	)
	.get("/withdrawals/:withdrawalId/receipt", async ({ params, request, set, withdrawals }) => {
		const scope = await CompanyScopeGuard.execute(request.headers);
		CompanyScopeGuard.authorize(scope, "withdrawals", "read");
		if (!scope.companyId) throw new DomainError(WithdrawalErrors.WITHDRAWAL_MERCHANT_NOT_CONFIGURED);
		const receipt = await withdrawals.receipt(scope.companyId, params.withdrawalId, unitScope(scope));
		set.headers["cache-control"] = "private, no-store";
		set.headers["content-disposition"] = "attachment";
		set.headers["content-type"] = receipt.contentType;
		set.headers["x-content-type-options"] = "nosniff";
		return receipt.content;
	})
	.post(
		"/withdrawals/webhooks/simintpay",
		async ({ body, request, set, withdrawals }) => {
			const expected = process.env.SIMPAY_WEBHOOK_SECRET?.trim();
			const received = request.headers.get("x-simpay-signature") ?? "";
			const raw = body as string;
			const signature = expected ? createHmac("sha256", expected).update(raw).digest("hex") : "";
			const valid =
				received.length === signature.length &&
				received.length > 0 &&
				timingSafeEqual(Buffer.from(received), Buffer.from(signature));
			if (!valid) throw new DomainError(WithdrawalErrors.WITHDRAWAL_WEBHOOK_UNAUTHORIZED);
			let parsed: unknown;
			try {
				parsed = JSON.parse(raw);
			} catch {
				set.status = 422;
				return { ok: false };
			}
			if (!Value.Check(WithdrawalWebhookBody, parsed)) {
				set.status = 422;
				return { ok: false };
			}
			return withdrawals.webhook(parsed);
		},
		{ body: t.String(), parse: "text", response: t.Object({ ok: t.Boolean() }) },
	);

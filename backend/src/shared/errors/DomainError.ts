import type { StatusCodes } from "http-status-codes";
import { CashbackErrors, CashbackErrorsStatusCodes } from "@/modules/cashback/errors";
import { CategoryErrors, CategoryErrorsStatusCodes } from "@/modules/categories/errors";
import { CepErrors, CepErrorsStatusCodes } from "@/modules/cep/errors";
import { CompanyErrors, CompanyErrorsStatusCodes } from "@/modules/companies/errors";
import { CouponErrors, CouponErrorsStatusCodes } from "@/modules/coupons/errors";
import { CustomerErrors, CustomerErrorsStatusCodes } from "@/modules/customers/errors";
import { DeliveryErrors, DeliveryErrorsStatusCodes } from "@/modules/deliveries/errors";
import { DiscountErrors, DiscountErrorsStatusCodes } from "@/modules/discounts/errors";
import { InventoryErrors, InventoryErrorsStatusCodes } from "@/modules/inventory/errors";
import { LoyaltyErrors, LoyaltyErrorsStatusCodes } from "@/modules/loyalty/errors";
import { MarketingErrors, MarketingErrorsStatusCodes } from "@/modules/marketing/errors";
import { MediaErrors, MediaErrorsStatusCodes } from "@/modules/media/errors";
import { NeighborhoodErrors, NeighborhoodErrorsStatusCodes } from "@/modules/neighborhoods/errors";
import { OrderErrors, OrderErrorsStatusCodes } from "@/modules/orders/errors";
import { PaymentErrors, PaymentErrorsStatusCodes } from "@/modules/payments/errors";
import { PlatformFeeErrors, PlatformFeeErrorsStatusCodes } from "@/modules/platformFees/errors";
import { ProductReviewErrors, ProductReviewErrorsStatusCodes } from "@/modules/productReviews/errors";
import { ProductErrors, ProductErrorsStatusCodes } from "@/modules/products/errors";
import {
	PromotionalImageErrors,
	PromotionalImageErrorsStatusCodes,
} from "@/modules/promotionalImages/errors";
import { ReceiptTemplateErrors, ReceiptTemplateErrorsStatusCodes } from "@/modules/receiptTemplates/errors";
import { ReportErrors, ReportErrorsStatusCodes } from "@/modules/reports/errors";
import { ReviewErrors, ReviewErrorsStatusCodes } from "@/modules/reviews/errors";
import { StaffErrors, StaffErrorsStatusCodes } from "@/modules/staff/errors";
import { TagErrors, TagErrorsStatusCodes } from "@/modules/tags/errors";
import { UnitProductErrors, UnitProductErrorsStatusCodes } from "@/modules/unitProducts/errors";
import { UnitErrors, UnitErrorsStatusCodes } from "@/modules/units/errors";
import { UserErrors, UserErrorsStatusCodes } from "@/modules/users/errors";
import { WithdrawalErrors, WithdrawalErrorsStatusCodes } from "@/modules/withdrawals/errors";

export const DomainErrors = {
	...DeliveryErrors,
	...ReviewErrors,
	...UserErrors,
	...CashbackErrors,
	...LoyaltyErrors,
	...PaymentErrors,
	...CompanyErrors,
	...CouponErrors,
	...DiscountErrors,
	...MarketingErrors,
	...MediaErrors,
	...CustomerErrors,
	...OrderErrors,
	...StaffErrors,
	...UnitErrors,
	...NeighborhoodErrors,
	...CategoryErrors,
	...TagErrors,
	...ProductErrors,
	...ReceiptTemplateErrors,
	...ReportErrors,
	...PromotionalImageErrors,
	...UnitProductErrors,
	...ProductReviewErrors,
	...CepErrors,
	...InventoryErrors,
	...PlatformFeeErrors,
	...WithdrawalErrors,
} as const;
export const DomainErrorsStatusCodes: Record<keyof typeof DomainErrors, StatusCodes> = {
	...DeliveryErrorsStatusCodes,
	...ReviewErrorsStatusCodes,
	...UserErrorsStatusCodes,
	...CashbackErrorsStatusCodes,
	...LoyaltyErrorsStatusCodes,
	...PaymentErrorsStatusCodes,
	...CompanyErrorsStatusCodes,
	...CouponErrorsStatusCodes,
	...DiscountErrorsStatusCodes,
	...MarketingErrorsStatusCodes,
	...MediaErrorsStatusCodes,
	...CustomerErrorsStatusCodes,
	...OrderErrorsStatusCodes,
	...StaffErrorsStatusCodes,
	...UnitErrorsStatusCodes,
	...NeighborhoodErrorsStatusCodes,
	...CategoryErrorsStatusCodes,
	...TagErrorsStatusCodes,
	...ProductErrorsStatusCodes,
	...ReceiptTemplateErrorsStatusCodes,
	...ReportErrorsStatusCodes,
	...PromotionalImageErrorsStatusCodes,
	...UnitProductErrorsStatusCodes,
	...ProductReviewErrorsStatusCodes,
	...CepErrorsStatusCodes,
	...InventoryErrorsStatusCodes,
	...PlatformFeeErrorsStatusCodes,
	...WithdrawalErrorsStatusCodes,
};

export class DomainError extends Error {
	status: number;

	constructor(
		message: keyof typeof DomainErrors,
		readonly description?: string,
	) {
		super(message);
		this.status = DomainErrorsStatusCodes[message];
	}
}

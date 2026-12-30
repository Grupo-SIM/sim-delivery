import type { Prisma } from "sql";
import { CashbackErrors } from "@/modules/cashback/errors";
import { GetCashbackBalance } from "@/modules/cashback/useCases";
import { CouponErrors } from "@/modules/coupons/errors";
import { COUPON_UNUSED_STATUSES, ValidateCoupon } from "@/modules/coupons/useCases";
import { listCompanyDiscounts, resolveDiscountedPrice } from "@/modules/discounts/pricing";
import { InventoryLifecycle } from "@/modules/inventory/lifecycle";
import { LoyaltyErrors } from "@/modules/loyalty/errors";
import { GetLoyaltyBalance } from "@/modules/loyalty/useCases";
import {
	type EstimateRange,
	estimateTotalMinutes,
	freezeEstimateWindow,
} from "@/modules/orders/estimateDelivery";
import { generateDeliveryCode } from "@/modules/orders/generate-delivery-code";
import { buyerFeeBreakdown } from "@/modules/platformFees/buyerFeeBreakdown";
import { isSyntheticFee } from "@/modules/platformFees/buyerFeeTotals";
import { ChargeQuoteUnavailableError, quoteOrderCharge } from "@/modules/platformFees/chargeQuote";
import { isUnitOpen } from "@/modules/units/isUnitOpen";
import { resolveDelivery } from "@/modules/units/resolveDelivery";
import { isWithinAvailability } from "@/shared/availabilityWindow";
import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { completeUnitWhere, resolveCnpj } from "@/shared/resolve-cnpj";
import type { CreateOrderBody, OrderReturn } from "../dtos";
import { OrderErrors } from "../errors";
import { originColumns } from "../origin";

interface WindowRow {
	availableFrom?: string | null;
	availableUntil?: string | null;
}

/** An unpaid order this recent and identical to the new request is reused: the buyer retries payment on it instead of piling up unpaid orders. */
const REUSABLE_UNPAID_ORDER_WINDOW_MS = 30 * 60 * 1_000;

interface OrderLine {
	note: string | null;
	options: { groupName: string; optionId: string | null; optionName: string; quantity: number }[];
	quantity: number;
	unitProductId: string | null;
}

function lineSignature(line: OrderLine): string {
	return JSON.stringify([
		line.unitProductId,
		line.quantity,
		line.note ?? "",
		line.options
			.map(option => `${option.optionId ?? `${option.groupName}/${option.optionName}`}:${option.quantity}`)
			.sort(),
	]);
}

export class CreateOrder {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(
		userId: string,
		data: CreateOrderBody,
		requestContext?: { ip?: string; userAgent?: string },
	): Promise<OrderReturn> {
		const {
			couponCode,
			deliveryMethod,
			idempotencyKey,
			items,
			redeemCashbackCents,
			redeemLoyaltyPoints,
			unitSlug,
			slug,
		} = data;
		// A pickup goes nowhere: the address sent with it could even be someone else's.
		const addressId = (deliveryMethod === "delivery" && data.addressId) || null;

		if (items.length === 0) throw new DomainError(OrderErrors.EMPTY_ORDER);

		const company = await this.prisma.company.findUnique({ where: { slug } });
		if (!company) throw new DomainError(OrderErrors.COMPANY_NOT_FOUND);

		const unit = await this.prisma.unit.findFirst({
			include: { deliveryZones: true, hours: true },
			where: { active: true, companyId: company.id, slug: unitSlug, ...completeUnitWhere(company) },
		});
		if (!unit) throw new DomainError(OrderErrors.UNIT_NOT_FOUND);
		const unitId = unit.id;

		const customer = await this.prisma.customer.upsert({
			create: { companyId: company.id, userId },
			update: {},
			where: { companyId_userId: { companyId: company.id, userId } },
		});
		const existingOrder = await this.findOrderByIdempotencyKey(customer.id, idempotencyKey);
		if (existingOrder) return existingOrder;

		if (!isUnitOpen(unit.hours ?? [], unit.isOpenManual, new Date(), unit.timeZone)) {
			throw new DomainError(OrderErrors.UNIT_CLOSED);
		}
		if (!unit.deliveryMethods.includes(deliveryMethod))
			throw new DomainError(OrderErrors.DELIVERY_METHOD_UNAVAILABLE);

		let deliveryFee = 0;
		let transportEta: EstimateRange | null = null;
		if (deliveryMethod === "delivery") {
			const address =
				addressId &&
				(await this.prisma.address.findFirst({
					where: { customerId: customer.id, deletedAt: null, id: addressId },
				}));
			if (!address) throw new DomainError(OrderErrors.DELIVERY_ADDRESS_REQUIRED);

			const delivery = await resolveDelivery(this.prisma, unit, address);
			({ deliveryFee } = delivery);
			transportEta = { max: delivery.etaMaxMinutes ?? null, min: delivery.etaMinMinutes ?? null };
		}

		// Resolve prices from unit product associations
		const unitProducts = (await this.prisma.unitProduct.findMany({
			include: {
				additionalOptions: true,
				categories: { include: { category: true } },
				optionOverrides: true,
				product: {
					include: {
						categories: { include: { category: true } },
						optionGroups: { include: { options: true } },
						tags: true,
					},
				},
				tags: true,
			},
			where: { id: { in: items.map(i => i.unitProductId) }, unitId },
		} as never)) as Array<{
			available: boolean;
			id: string;
			priceCentsOverride: number | null;
			promotionalPriceCents: number | null;
			stock: number | null;
			categories?: Array<{ categoryId: string; category?: WindowRow }>;
			categoriesOverridden?: boolean;
			windowOverridden?: boolean;
			availableFrom?: string | null;
			availableUntil?: string | null;
			tags?: Array<{ tagId: string }>;
			tagsOverridden?: boolean;
			additionalOptions: Array<{
				available: boolean;
				groupId: string;
				id: string;
				maxPerItem: number | null;
				name: string;
				priceDeltaCents: number;
			}>;
			optionOverrides: Array<{
				available: boolean | null;
				maxPerItem: number | null;
				name: string | null;
				optionId: string;
				priceDeltaCents: number | null;
			}>;
			product: {
				basePriceCents: number;
				availableFrom?: string | null;
				availableUntil?: string | null;
				categories?: Array<{ categoryId: string; category?: WindowRow }>;
				id: string;
				tags?: Array<{ tagId: string }>;
				title: string;
				optionGroups: Array<{
					id: string;
					maxSelect: number | null;
					required: boolean;
					priceRule: string;
					allowRepeatSelection: boolean;
					name: string;
					options: Array<{
						available: boolean;
						id: string;
						maxPerItem: number | null;
						name: string;
						priceDeltaCents: number;
					}>;
				}>;
			};
		}>;
		const exclusionStore = this.prisma as unknown as {
			unitProductExcludedOption: {
				findMany: (args: {
					where: { unitProductId: { in: string[] } };
				}) => Promise<{ optionId: string; unitProductId: string }[]>;
			};
		};
		const exclusions = exclusionStore.unitProductExcludedOption
			? await exclusionStore.unitProductExcludedOption.findMany({
					where: { unitProductId: { in: unitProducts.map(association => association.id) } },
				})
			: [];
		const excludedByAssociation = new Map<string, Set<string>>();
		for (const exclusion of exclusions) {
			const ids = excludedByAssociation.get(exclusion.unitProductId) ?? new Set<string>();
			ids.add(exclusion.optionId);
			excludedByAssociation.set(exclusion.unitProductId, ids);
		}

		const discounts = await listCompanyDiscounts(this.prisma, company.id);

		const now = new Date();
		const resolvedItems = items.map((item, lineIndex) => {
			const assoc = unitProducts.find(up => up.id === item.unitProductId);
			// Paused by the unit: the menu hides it, but an open cart may still carry it.
			if (!assoc || assoc.available === false) throw new DomainError(OrderErrors.INVALID_ITEM);
			// Items outside their daily window (product or all of its categories) are not orderable.
			const isVisible = (window: WindowRow) =>
				isWithinAvailability(window, unit.hours ?? [], now, unit.timeZone);
			const itemCategories = (assoc.categoriesOverridden ? assoc.categories : assoc.product.categories) ?? [];
			if (
				!isVisible(assoc.windowOverridden ? assoc : assoc.product) ||
				(itemCategories.length > 0 &&
					!itemCategories.some(item => !item.category || isVisible(item.category)))
			) {
				throw new DomainError(OrderErrors.INVALID_ITEM);
			}
			const selections = item.options ?? [];
			if (new Set(selections.map(selection => selection.optionId)).size !== selections.length) {
				throw new DomainError(OrderErrors.INVALID_OPTIONS);
			}
			const localOptionIds = new Set((assoc.additionalOptions ?? []).map(option => option.id));
			const excludedOptionIds = excludedByAssociation.get(assoc.id) ?? new Set<string>();
			let optionDelta = 0;
			const snapshots: {
				groupName: string;
				/** Null for an option exclusive to the unit: the snapshot only references shared ones. */
				optionId: string | null;
				optionName: string;
				priceDeltaCents: number;
				quantity: number;
			}[] = [];
			const overridesByOptionId = new Map(
				(assoc.optionOverrides ?? []).map(override => [override.optionId, override]),
			);
			const optionGroups = (assoc.product.optionGroups ?? []).map(group => ({
				...group,
				options: [
					...group.options.map(option => {
						const override = overridesByOptionId.get(option.id);
						return {
							...option,
							available: override?.available ?? option.available,
							maxPerItem: override?.maxPerItem ?? option.maxPerItem,
							name: override?.name ?? option.name,
							priceDeltaCents: override?.priceDeltaCents ?? option.priceDeltaCents,
						};
					}),
					...(assoc.additionalOptions ?? []).filter(option => option.groupId === group.id),
				],
			}));
			for (const group of optionGroups) {
				const selected = selections
					.map(selection => ({
						...selection,
						option: group.options.find(option => option.id === selection.optionId),
					}))
					.filter(selection => selection.option);
				const selectedQuantity = selected.reduce((sum, selection) => sum + selection.quantity, 0);
				if (
					(group.required && selectedQuantity < 1) ||
					(group.maxSelect != null && selectedQuantity > group.maxSelect)
				)
					throw new DomainError(OrderErrors.INVALID_OPTIONS);
				for (const selection of selected) {
					const option = selection.option!;
					if (
						option.available === false ||
						excludedOptionIds.has(option.id) ||
						(!group.allowRepeatSelection && selection.quantity > 1)
					)
						throw new DomainError(OrderErrors.INVALID_OPTIONS);
					snapshots.push({
						groupName: group.name,
						optionId: localOptionIds.has(option.id) ? null : option.id,
						optionName: option.name,
						priceDeltaCents: option.priceDeltaCents,
						quantity: selection.quantity,
					});
				}
				const deltas = selected.flatMap(selection =>
					Array.from({ length: selection.quantity }, () => selection.option!.priceDeltaCents),
				);
				if (group.priceRule === "highest") optionDelta += deltas.length ? Math.max(...deltas) : 0;
				else if (group.priceRule === "average")
					optionDelta += deltas.length
						? Math.round(deltas.reduce((sum, delta) => sum + delta, 0) / deltas.length)
						: 0;
				else optionDelta += deltas.reduce((sum, delta) => sum + delta, 0);
			}
			if (
				selections.some(
					selection =>
						!optionGroups.some(group => group.options.some(option => option.id === selection.optionId)),
				)
			) {
				throw new DomainError(OrderErrors.INVALID_OPTIONS);
			}
			const unitPrice =
				resolveDiscountedPrice(
					discounts,
					{
						categoryIds:
							(assoc.categoriesOverridden ? assoc.categories : assoc.product.categories)?.map(
								category => category.categoryId,
							) ?? [],
						productId: assoc.product.id,
						tagIds: (assoc.tagsOverridden ? assoc.tags : assoc.product.tags)?.map(tag => tag.tagId) ?? [],
						unitId,
					},
					assoc.promotionalPriceCents ?? assoc.priceCentsOverride ?? assoc.product.basePriceCents,
				).priceCents + optionDelta;
			return {
				legacyStock: assoc.stock,
				lineIndex,
				note: item.note ?? null,
				options: snapshots,
				productId: assoc.product.id,
				productName: assoc.product.title,
				quantity: item.quantity,
				selectedOptions: selections,
				total: unitPrice * item.quantity,
				unitPrice,
				unitProductId: assoc.id,
			};
		});

		const estimate = estimateTotalMinutes(
			{ max: unit.prepTimeMaxMinutes, min: unit.prepTimeMinMinutes },
			transportEta,
		);
		const subtotal = resolvedItems.reduce((sum, i) => sum + i.total, 0);
		if (deliveryMethod === "delivery" && unit.minOrderCents > 0 && subtotal < unit.minOrderCents)
			throw new DomainError(OrderErrors.BELOW_MIN_ORDER);
		const feeItems = resolvedItems.map(item => ({
			key: String(item.lineIndex),
			quantity: item.quantity,
			unitPrice: item.unitPrice,
		}));

		const reusable = await this.findReusableUnpaidOrder({
			addressId,
			couponCode,
			customerId: customer.id,
			deliveryFee,
			deliveryMethod,
			lines: resolvedItems.map(item => ({
				note: item.note,
				options: item.options,
				quantity: item.quantity,
				unitProductId: item.unitProductId,
			})),
			loyaltyActive: company.loyaltyEnabled && unit.loyaltyEnabled,
			redeemCashbackCents: redeemCashbackCents ?? 0,
			redeemLoyaltyPoints: redeemLoyaltyPoints ?? 0,
			subtotal,
			unitId,
		});
		if (reusable) return reusable;

		let couponId: string | null = null;
		let discountCents = 0;
		if (couponCode) {
			const couponResult = await new ValidateCoupon(this.prisma).execute({
				code: couponCode,
				customerId: customer.id,
				items: items.map(item => ({ unitProductId: item.unitProductId })),
				orderSubtotal: subtotal,
				slug,
				unitId,
			});
			couponId = couponResult.couponId;
			discountCents = couponResult.discountCents;
		}

		let cashbackCentsRedeemed = 0;
		const loyaltyActive = company.loyaltyEnabled && unit.loyaltyEnabled;
		if (loyaltyActive && redeemCashbackCents && redeemCashbackCents > 0) {
			const { balanceCents } = await new GetCashbackBalance(this.prisma).execute(userId, slug);
			if (redeemCashbackCents > balanceCents) throw new DomainError(CashbackErrors.INSUFFICIENT_BALANCE);
			cashbackCentsRedeemed = redeemCashbackCents;
		}

		let loyaltyPointsRedeemed = 0;
		if (loyaltyActive && redeemLoyaltyPoints && redeemLoyaltyPoints > 0) {
			const { balancePoints } = await new GetLoyaltyBalance(this.prisma).execute(userId, slug);
			if (redeemLoyaltyPoints > balancePoints) throw new DomainError(LoyaltyErrors.INSUFFICIENT_BALANCE);
			loyaltyPointsRedeemed = redeemLoyaltyPoints;
		}

		let remainingSubtotal = Math.max(0, subtotal - discountCents);
		cashbackCentsRedeemed = Math.min(cashbackCentsRedeemed, remainingSubtotal);
		remainingSubtotal -= cashbackCentsRedeemed;
		loyaltyPointsRedeemed = Math.min(loyaltyPointsRedeemed, remainingSubtotal);
		remainingSubtotal -= loyaltyPointsRedeemed;
		// SimIntPay prices the charge from the merchant base; Delivery stores its quote, never its own fee math.
		const quote = await quoteOrderCharge({
			company,
			deliveryAmountCents: deliveryFee,
			items: feeItems,
			itemsAmountCents: remainingSubtotal,
		}).catch(error => {
			if (error instanceof ChargeQuoteUnavailableError)
				throw new DomainError(OrderErrors.PRICING_UNAVAILABLE, error.message);
			throw error;
		});
		const total = quote.totalAmountCents;
		const calculatedFees = await buyerFeeBreakdown(this.prisma, company.id, feeItems, quote.additiveFeeCents);

		try {
			const order = await this.prisma.$transaction(async tx => {
				if (couponId) {
					// Serialize per coupon so two simultaneous orders cannot exceed the per-customer limit.
					await tx.$executeRaw`SELECT 1 FROM "coupon" WHERE "id" = ${couponId} FOR UPDATE`;
					const coupon = await tx.coupon.findUnique({
						select: { maxUsesPerCustomer: true },
						where: { id: couponId },
					});
					if (coupon?.maxUsesPerCustomer != null) {
						const usedByCustomer = await tx.order.count({
							where: {
								couponId,
								customerId: customer.id,
								status: { notIn: COUPON_UNUSED_STATUSES },
							},
						});
						if (usedByCustomer >= coupon.maxUsesPerCustomer) {
							throw new DomainError(CouponErrors.COUPON_EXHAUSTED);
						}
					}
				}
				const created = await tx.order.create({
					data: {
						...originColumns(data.origin),
						addressId,
						buyerFeeRevision: quote.additiveRevision,
						buyerFeeTotalCents: quote.additiveFeeCents,
						cashbackCentsRedeemed,
						cnpj: resolveCnpj(company.cnpjSource, unit.cnpj, company.cnpj),
						companyId: company.id,
						couponId,
						customerId: customer.id,
						deliveryCode: generateDeliveryCode(),
						deliveryFee,
						deliveryMethod,
						discountCents,
						estimatedMaxMinutes: estimate?.maxMinutes ?? null,
						estimatedMinMinutes: estimate?.minMinutes ?? null,
						idempotencyKey,
						loyaltyPointsRedeemed,
						marketingAttribution: data.marketingAttribution
							? {
									...data.marketingAttribution,
									consentedAt: new Date().toISOString(),
									ip: requestContext?.ip?.slice(0, 64),
									sourceUrl: data.marketingAttribution.sourceUrl
										? (() => {
												const url = new URL(data.marketingAttribution.sourceUrl);
												return `${url.origin}${url.pathname}`;
											})()
										: undefined,
									userAgent: requestContext?.userAgent?.slice(0, 1024),
								}
							: undefined,
						// Zero-value orders do not need an external payment authorization.
						status: total === 0 ? "recebido" : "awaiting_payment",
						subtotal,
						total,
						unitId,
						...(total === 0 && estimate
							? (() => {
									const window = freezeEstimateWindow(
										new Date(),
										estimate,
										unit.prepTimeMaxMinutes ?? unit.prepTimeMinMinutes ?? 0,
									);
									return {
										estimatedDeliveryFromAt: window.from,
										estimatedDeliveryToAt: window.to,
										estimatedPrepEndAt: window.prepEnd,
									};
								})()
							: {}),
					},
				});

				await tx.orderStatusEvent?.create({
					data: {
						orderId: created.id,
						status: created.status,
					},
				});

				if (couponId) {
					// Checked again in the write itself: simultaneous orders cannot share the last use.
					const claimed = await tx.coupon.updateMany({
						data: { usedCount: { increment: 1 } },
						where: {
							id: couponId,
							OR: [{ maxUses: null }, { maxUses: { gt: this.prisma.coupon.fields.usedCount } }],
						},
					});
					if (claimed.count === 0) throw new DomainError(CouponErrors.COUPON_EXHAUSTED);
				}

				if (cashbackCentsRedeemed > 0 || loyaltyPointsRedeemed > 0)
					await assertCreditsStillAvailable(tx, customer.id, cashbackCentsRedeemed, loyaltyPointsRedeemed);

				if (cashbackCentsRedeemed > 0) {
					await tx.cashbackLedger.create({
						data: {
							amount: -cashbackCentsRedeemed,
							customerId: customer.id,
							orderId: created.id,
							type: "redemption",
						},
					});
				}

				if (loyaltyPointsRedeemed > 0) {
					await tx.loyaltyLedger.create({
						data: {
							amount: -loyaltyPointsRedeemed,
							customerId: customer.id,
							orderId: created.id,
							type: "redemption",
						},
					});
				}

				const createdItems: Array<{ id: string; item: (typeof resolvedItems)[number] }> = [];
				for (const item of resolvedItems) {
					const orderItem = await tx.orderItem.create({
						data: {
							...item,
							legacyStock: undefined,
							lineIndex: undefined,
							options: undefined,
							orderId: created.id,
							selectedOptions: undefined,
						} as never,
					});
					createdItems.push({ id: orderItem.id, item });
					if (item.options.length > 0) {
						await tx.orderItemOption.createMany({
							data: item.options.map(option => ({ ...option, orderItemId: orderItem.id })),
						});
					}
				}

				for (const fee of calculatedFees.fees) {
					const snapshot = await tx.orderFeeSnapshot.create({
						data: {
							amountCents: fee.amountCents,
							applicationScope: fee.applicationScope,
							configuredFixed: fee.fixedValue,
							configuredPercentage: fee.percentageValue,
							displayMode: fee.displayMode,
							name: fee.components?.length
								? fee.components.map(component => component.name).join(" + ")
								: fee.name,
							orderId: created.id,
							platformFeeId: isSyntheticFee(fee.id) ? null : fee.id,
						},
					});
					if (fee.items.length > 0) {
						await tx.orderItemFeeSnapshot.createMany({
							data: fee.items.map(itemFee => ({
								amountCents: itemFee.amountCents,
								orderFeeSnapshotId: snapshot.id,
								orderItemId: createdItems[Number(itemFee.itemKey)]!.id,
								unitAmountCents: itemFee.unitAmountCents,
							})),
						});
					}
				}
				const costs = await InventoryLifecycle.reserve(
					tx,
					created.id,
					unitId,
					createdItems.map(({ id, item }) => ({
						legacyStock: item.legacyStock,
						options: item.selectedOptions,
						orderItemId: id,
						productId: item.productId,
						quantity: item.quantity,
						unitProductId: item.unitProductId,
					})),
				);
				const itemDiscount = Math.min(
					subtotal,
					discountCents + cashbackCentsRedeemed + loyaltyPointsRedeemed,
				);
				let distributed = 0;
				for (const [index, { id, item }] of createdItems.entries()) {
					const share =
						index === createdItems.length - 1
							? itemDiscount - distributed
							: Math.floor((itemDiscount * item.total) / subtotal);
					distributed += share;
					const costCents = costs.has(id) ? Math.round(costs.get(id)!) : null;
					await tx.orderItem.update({
						data: { costCents, costCentsAtSale: costCents, netRevenueCents: item.total - share },
						where: { id },
					});
				}

				return tx.order.findUniqueOrThrow({
					include: {
						feeSnapshots: { include: { itemFees: true } },
						items: { include: { feeSnapshots: true, optionSnapshots: true } },
					},
					where: { id: created.id },
				});
			});

			return {
				...order,
				fees: order.feeSnapshots ?? [],
				items: order.items.map(item => {
					const embeddedFeeCents = (item.feeSnapshots ?? [])
						.filter(
							fee =>
								(order.feeSnapshots ?? []).find(snapshot => snapshot.id === fee.orderFeeSnapshotId)
									?.displayMode === "embedded",
						)
						.reduce((sum, fee) => sum + fee.amountCents, 0);
					return {
						...item,
						displayTotal: item.total + embeddedFeeCents,
						displayUnitPrice: item.unitPrice + Math.round(embeddedFeeCents / item.quantity),
						fees: item.feeSnapshots ?? [],
						options: item.optionSnapshots,
					};
				}),
				refundPending: false,
			};
		} catch (error) {
			if (!isDuplicateIdempotencyKeyError(error)) throw error;
			const duplicate = await this.findOrderByIdempotencyKey(customer.id, idempotencyKey);
			if (!duplicate) throw error;
			return duplicate;
		}
	}

	/** Recent awaiting-payment order of this customer with the same items, address, coupon, redemptions and amounts. */
	private async findReusableUnpaidOrder(request: {
		addressId: string | null;
		couponCode?: string | null;
		customerId: string;
		deliveryFee: number;
		deliveryMethod: string;
		lines: OrderLine[];
		loyaltyActive: boolean;
		redeemCashbackCents: number;
		redeemLoyaltyPoints: number;
		subtotal: number;
		unitId: string;
	}): Promise<OrderReturn | null> {
		const candidates = await this.prisma.order.findMany({
			include: { coupon: { select: { code: true } }, items: { include: { optionSnapshots: true } } },
			orderBy: { createdAt: "desc" },
			where: {
				addressId: request.addressId,
				createdAt: { gte: new Date(Date.now() - REUSABLE_UNPAID_ORDER_WINDOW_MS) },
				customerId: request.customerId,
				deliveryFee: request.deliveryFee,
				deliveryMethod: request.deliveryMethod,
				OR: [{ payment: { is: null } }, { payment: { is: { status: { not: "confirmed" } } } }],
				status: "awaiting_payment",
				subtotal: request.subtotal,
				unitId: request.unitId,
			},
		});
		const wanted = request.lines.map(lineSignature).sort();
		const sameCoupon = (code?: string | null) =>
			(code ?? "").toLowerCase() === (request.couponCode ?? "").trim().toLowerCase();
		const match = candidates.find(candidate => {
			const afterCoupon = Math.max(0, candidate.subtotal - candidate.discountCents);
			const cashback = request.loyaltyActive ? Math.min(request.redeemCashbackCents, afterCoupon) : 0;
			const loyalty = request.loyaltyActive
				? Math.min(request.redeemLoyaltyPoints, afterCoupon - cashback)
				: 0;
			if (
				candidate.cashbackCentsRedeemed !== cashback ||
				candidate.loyaltyPointsRedeemed !== loyalty ||
				!sameCoupon(candidate.coupon?.code)
			)
				return false;
			const have = candidate.items
				.map(item =>
					lineSignature({
						note: item.note,
						options: item.optionSnapshots,
						quantity: item.quantity,
						unitProductId: item.unitProductId,
					}),
				)
				.sort();
			return have.length === wanted.length && have.every((signature, index) => signature === wanted[index]);
		});
		return match ? this.findOrderByWhere({ id: match.id }) : null;
	}

	private findOrderByIdempotencyKey(customerId: string, idempotencyKey: string): Promise<OrderReturn | null> {
		return this.findOrderByWhere({ customerId, idempotencyKey });
	}

	private async findOrderByWhere(where: Prisma.OrderWhereInput): Promise<OrderReturn | null> {
		const order = await this.prisma.order.findFirst({
			include: {
				feeSnapshots: { include: { itemFees: true } },
				items: { include: { feeSnapshots: true, optionSnapshots: true } },
			},
			where,
		});
		if (!order) return null;

		return {
			...order,
			fees: order.feeSnapshots ?? [],
			items: order.items.map(item => {
				const embeddedFeeCents = (item.feeSnapshots ?? [])
					.filter(
						fee =>
							(order.feeSnapshots ?? []).find(snapshot => snapshot.id === fee.orderFeeSnapshotId)
								?.displayMode === "embedded",
					)
					.reduce((sum, fee) => sum + fee.amountCents, 0);
				return {
					...item,
					displayTotal: item.total + embeddedFeeCents,
					displayUnitPrice: item.unitPrice + Math.round(embeddedFeeCents / item.quantity),
					fees: item.feeSnapshots ?? [],
					options: item.optionSnapshots,
				};
			}),
			refundPending: false,
		};
	}
}

/** Serializes the customer's redemptions, so simultaneous orders cannot spend the same balance twice. */
async function assertCreditsStillAvailable(
	tx: Parameters<Parameters<PrismaInstance["$transaction"]>[0]>[0],
	customerId: string,
	cashbackCents: number,
	loyaltyPoints: number,
): Promise<void> {
	// NO KEY: the order just inserted already holds a key share lock on this row, which FOR UPDATE would deadlock with.
	await tx.$queryRaw`SELECT "id" FROM "customer" WHERE "id" = ${customerId} FOR NO KEY UPDATE`;
	const balance = { _sum: { amount: true }, where: { customerId } } as const;
	const [cashback, loyalty] = [
		await tx.cashbackLedger.aggregate(balance),
		await tx.loyaltyLedger.aggregate(balance),
	];
	if (cashbackCents > (cashback._sum.amount ?? 0)) throw new DomainError(CashbackErrors.INSUFFICIENT_BALANCE);
	if (loyaltyPoints > (loyalty._sum.amount ?? 0)) throw new DomainError(LoyaltyErrors.INSUFFICIENT_BALANCE);
}

function isDuplicateIdempotencyKeyError(error: unknown): boolean {
	if (typeof error !== "object" || error === null || !("code" in error)) return false;
	return error.code === "P2002";
}

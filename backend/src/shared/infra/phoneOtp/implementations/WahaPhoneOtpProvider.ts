import { APIError } from "better-auth/api";
import { type PrismaInstance, prisma } from "@/shared/infra/sql";
import { getWahaClientOptions, WahaClient } from "@/shared/infra/whatsapp";
import { type PhoneOtpContext, PhoneOtpProvider } from "../models/PhoneOtpProvider";

type OtpDatabase = Pick<PrismaInstance, "company" | "order" | "unit">;
type Connection = { connectedPhone: string | null; sessionName: string } | null | undefined;

const connectionSelect = { select: { connectedPhone: true, sessionName: true } } as const;

export class WahaPhoneOtpProvider extends PhoneOtpProvider {
	private readonly client: WahaClient;

	constructor(
		client: WahaClient = new WahaClient(getWahaClientOptions()),
		private readonly database: OtpDatabase = prisma,
	) {
		super();
		this.client = client;
	}

	/**
	 * Session priority: unit the visitor already accessed, unit of their last order (known customer),
	 * company WhatsApp, explicit default WAHA session, any connected unit of the company, otherwise phone login is not enabled.
	 */
	async sendCode(phoneNumber: string, code: string, context: PhoneOtpContext = {}): Promise<void> {
		const session = await this.resolveSession(phoneNumber, context);
		if (!session) {
			throw new APIError("FORBIDDEN", {
				code: "PHONE_LOGIN_NOT_ENABLED",
				message: "Login por celular não foi habilitado nesta empresa. Entre por e-mail.",
			});
		}
		return this.client.sendText(
			phoneNumber,
			`Seu código de acesso é ${code}. Ele expira em 30 minutos. Não compartilhe este código.`,
			session.name,
		);
	}

	private async resolveSession(
		phoneNumber: string,
		{ unitSlug }: PhoneOtpContext,
	): Promise<{ name?: string } | null> {
		const slug = process.env.COMPANY_SLUG?.trim();
		const company = slug
			? await this.database.company.findFirst({
					select: { id: true, whatsAppConnection: connectionSelect },
					where: { slug },
				})
			: null;

		if (company) {
			const accessedUnit = unitSlug
				? await this.database.unit.findFirst({
						select: { whatsAppConnection: connectionSelect },
						where: { companyId: company.id, slug: unitSlug },
					})
				: null;
			const accessed = connected(accessedUnit?.whatsAppConnection);
			if (accessed) return accessed;

			const lastOrder = await this.database.order.findFirst({
				orderBy: { createdAt: "desc" },
				select: { unit: { select: { whatsAppConnection: connectionSelect } } },
				where: { companyId: company.id, customer: { user: { phoneNumber } } },
			});
			const ordered = connected(lastOrder?.unit.whatsAppConnection);
			if (ordered) return ordered;

			const companySession = connected(company.whatsAppConnection);
			if (companySession) return companySession;
		}

		if (process.env.WAHA_SESSION?.trim()) return {};
		if (!company) return null;

		const connectedUnit = await this.database.unit.findFirst({
			orderBy: { createdAt: "asc" },
			select: { whatsAppConnection: connectionSelect },
			where: { companyId: company.id, whatsAppConnection: { connectedPhone: { not: null } } },
		});
		return connected(connectedUnit?.whatsAppConnection);
	}
}

function connected(connection: Connection): { name: string } | null {
	return connection?.connectedPhone ? { name: connection.sessionName } : null;
}

import { UnitErrors } from "@/modules/units/errors";
import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import {
	getWahaClientOptions,
	WahaClient,
	WahaRequestError,
	type WahaSessionInfo,
} from "@/shared/infra/whatsapp";
import { buildCompanyWhatsAppSessionName } from "@/shared/infra/whatsapp/session-name";
import { WhatsAppSessionRecovery } from "@/shared/infra/whatsapp/WhatsAppSessionRecovery";
import type { CompanyWhatsAppReturn } from "../dtos";

type Connection = NonNullable<Awaited<ReturnType<PrismaInstance["companyWhatsAppConnection"]["findUnique"]>>>;

export { buildCompanyWhatsAppSessionName };

function asReturn(connection: Connection, status = connection.lastStatus): CompanyWhatsAppReturn {
	return {
		configured: true,
		connectedPhone: connection.connectedPhone,
		lastConnectedAt: connection.lastConnectedAt?.toISOString() ?? null,
		lastError: connection.lastError,
		lastSyncedAt: connection.lastSyncedAt?.toISOString() ?? null,
		sessionName: connection.sessionName,
		status: status ?? null,
	};
}

export class CompanyWhatsApp {
	private readonly recovery = new WhatsAppSessionRecovery();
	constructor(
		private readonly prisma: PrismaInstance,
		private readonly getWaha = () => new WahaClient(getWahaClientOptions()),
	) {}

	async get(companyId: string): Promise<CompanyWhatsAppReturn> {
		const connection = await this.prisma.companyWhatsAppConnection.findUnique({ where: { companyId } });
		if (!connection)
			return {
				configured: false,
				connectedPhone: null,
				lastConnectedAt: null,
				lastError: null,
				lastSyncedAt: null,
				sessionName: null,
				status: null,
			};
		try {
			let session = await this.getWaha().getSession(connection.sessionName);
			if (session.status === "FAILED" && this.recovery.shouldRestart(connection.sessionName))
				session = await this.getWaha().restartSession(connection.sessionName);
			return await this.sync(connection, session);
		} catch {
			const failed = await this.prisma.companyWhatsAppConnection.update({
				data: { lastError: "Não foi possível consultar a sessão WAHA.", lastSyncedAt: new Date() },
				where: { companyId },
			});
			return asReturn(failed, failed.lastStatus ?? "FAILED");
		}
	}

	async connect(companyId: string): Promise<CompanyWhatsAppReturn> {
		const company = await this.prisma.company.findUniqueOrThrow({
			select: { slug: true },
			where: { id: companyId },
		});
		const connection = await this.prisma.companyWhatsAppConnection.upsert({
			create: { companyId, sessionName: buildCompanyWhatsAppSessionName(company.slug) },
			update: {},
			where: { companyId },
		});
		try {
			let session: WahaSessionInfo;
			try {
				session = await this.getWaha().getSession(connection.sessionName);
			} catch (error) {
				if (!(error instanceof WahaRequestError) || error.status !== 404) throw error;
				session = await this.getWaha().createSession(connection.sessionName, {
					"sim-delivery.companyId": companyId,
				});
			}
			if (session.status === "STOPPED") session = await this.getWaha().startSession(connection.sessionName);
			else if (session.status === "FAILED")
				session = await this.getWaha().restartSession(connection.sessionName);
			return this.sync(connection, session);
		} catch {
			await this.prisma.companyWhatsAppConnection.update({
				data: { lastError: "Não foi possível iniciar a sessão WAHA.", lastSyncedAt: new Date() },
				where: { companyId },
			});
			throw new DomainError(UnitErrors.WHATSAPP_UNAVAILABLE);
		}
	}

	async qr(companyId: string): Promise<string> {
		const connection = await this.prisma.companyWhatsAppConnection.findUnique({
			where: { companyId },
		});
		if (!connection) throw new DomainError(UnitErrors.WHATSAPP_NOT_CONFIGURED);
		try {
			return await this.getWaha().getQrDataUrl(connection.sessionName);
		} catch (error) {
			console.error(`Failed to get QR code of company WhatsApp ${companyId}`, error);
			throw new DomainError(UnitErrors.WHATSAPP_UNAVAILABLE);
		}
	}

	async disconnect(companyId: string): Promise<CompanyWhatsAppReturn> {
		const connection = await this.prisma.companyWhatsAppConnection.findUnique({
			where: { companyId },
		});
		if (!connection) throw new DomainError(UnitErrors.WHATSAPP_NOT_CONFIGURED);
		try {
			return await this.sync(connection, await this.getWaha().logoutSession(connection.sessionName));
		} catch (error) {
			console.error(`Failed to disconnect company WhatsApp ${companyId}`, error);
			throw new DomainError(UnitErrors.WHATSAPP_UNAVAILABLE);
		}
	}

	private async sync(connection: Connection, session: WahaSessionInfo): Promise<CompanyWhatsAppReturn> {
		const digits = session.me?.id.split("@")[0]?.replace(/\D/g, "");
		const updated = await this.prisma.companyWhatsAppConnection.update({
			data: {
				connectedPhone: digits ? `+${digits}` : null,
				...(session.status === "WORKING" ? { lastConnectedAt: new Date() } : {}),
				lastError: null,
				lastStatus: session.status,
				lastSyncedAt: new Date(),
			},
			where: { companyId: connection.companyId },
		});
		return asReturn(updated, session.status);
	}
}

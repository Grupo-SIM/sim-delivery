import { describe, expect, test } from "bun:test";
import {
	CreateCompany,
	DeleteCompany,
	ListCompanies,
	UpdateCompany,
} from "../../src/modules/companies/useCases";
import { ProvisionCompanyOwner } from "../../src/modules/companies/useCases/ProvisionCompanyOwner";
import { InviteStaff } from "../../src/modules/staff/useCases";
import type { SimpayClient } from "../../src/shared/infra/simpay";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

const slug = () => `loja-${crypto.randomUUID()}`;
const failWith = (reason: unknown) => async () => {
	throw reason;
};

describe("creating a company", () => {
	const input = () => ({ name: "Loja", ownerEmail: " Dona@Example.test ", slug: slug() });
	const creating = (provisionPlatform: () => Promise<unknown> = async () => ({ id: "platform" })) =>
		new CreateCompany(prisma, { provisionPlatform } as unknown as SimpayClient);

	test("saves it with the owner email normalized", async () => {
		const data = input();
		expect(await creating().execute(data)).toMatchObject({ ...data, ownerEmail: "dona@example.test" });
	});

	test("a provider failure keeps the company, and the same data resumes it", async () => {
		const data = input();
		for (const [reason, description] of [
			[new Error("Sem resposta"), "Sem resposta"],
			["down", "Falha na SIM INT PAY."],
		])
			await expect(creating(failWith(reason)).execute(data)).rejects.toMatchObject({
				description: expect.stringContaining(description as string),
				message: "WITHDRAWAL_PROVIDER_ERROR",
			});
		const { id } = await creating().execute(data);
		expect(await prisma.company.findMany({ where: { slug: data.slug } })).toMatchObject([{ id }]);
	});

	test("a slug in use is refused with other data, or once the company has an owner", async () => {
		const data = input();
		const company = await creating().execute(data);
		await expect(creating().execute({ ...data, name: "Outra" })).rejects.toThrow("SLUG_TAKEN");
		await expect(creating().execute({ ...data, siteUrl: "https://x.test" })).rejects.toThrow("SLUG_TAKEN");
		await create.staff(company, "manager");
		await creating().execute(data);
		await create.staff(company, "owner");
		await expect(creating().execute(data)).rejects.toThrow("SLUG_TAKEN");
		expect(await prisma.company.findUniqueOrThrow({ where: { id: company.id } })).toMatchObject({
			name: "Loja",
			siteUrl: null,
		});
	});
});

describe("changing a company", () => {
	test("changes only what was sent, only in that company", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const update = new UpdateCompany(prisma);
		const packageName = `br.test.${company.slug.replace("-", "")}`;
		const next = slug();
		await update.execute({ companyId: company.id, ownerEmail: " Dona@Example.test ", packageName });
		expect(await update.execute({ companyId: company.id, name: "Nova", slug: next })).toMatchObject({
			name: "Nova",
			ownerEmail: "dona@example.test",
			packageName,
			siteUrl: company.siteUrl,
			slug: next,
		});
		expect(await update.execute({ companyId: company.id, ownerEmail: null, slug: next })).toMatchObject({
			ownerEmail: null,
		});
		expect(await prisma.company.findUniqueOrThrow({ where: { id: other.id } })).toEqual(other);
	});

	test("refuses the slug of another company and an unknown company", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const update = new UpdateCompany(prisma);
		await expect(update.execute({ companyId: company.id, slug: other.slug })).rejects.toThrow("SLUG_TAKEN");
		await expect(update.execute({ companyId: "missing", name: "X" })).rejects.toThrow("COMPANY_NOT_FOUND");
		expect(await prisma.company.findUniqueOrThrow({ where: { id: company.id } })).toEqual(company);
	});
});

test("companies are listed from the newest to the oldest", async () => {
	const old = await create.company({ createdAt: new Date(2020, 0, 1) });
	const recent = await create.company({ createdAt: new Date(2021, 0, 1) });
	const ids = (await new ListCompanies(prisma).execute()).map(({ id }) => id);
	expect(ids.indexOf(recent.id)).toBeLessThan(ids.indexOf(old.id));
	expect(ids).toContain(old.id);
});

test("deleting a company leaves the others", async () => {
	const [company, other] = [await create.company(), await create.company()];
	await create.unit(company);
	const remove = new DeleteCompany(prisma);
	await remove.execute(company.id);
	await expect(remove.execute(company.id)).rejects.toThrow("COMPANY_NOT_FOUND");
	expect(await prisma.company.findMany({ where: { id: { in: [company.id, other.id] } } })).toEqual([other]);
});

describe("provisioning owners", () => {
	function setup() {
		const merchants: { externalMerchantId: string; legalName: string }[] = [];
		const resets: string[] = [];
		const reset = async ({ body }: { body: { redirectTo: string } }) => resets.push(body.redirectTo);
		const invite = new InviteStaff(
			prisma,
			async ({ body }) => ({
				user: await prisma.user.create({
					data: { email: body.email, id: crypto.randomUUID(), name: body.name },
				}),
			}),
			reset,
		);
		const provisioning = (provisionOwner?: unknown) =>
			new ProvisionCompanyOwner(
				prisma,
				invite,
				{
					provisionOwner:
						provisionOwner ??
						(async (
							{ externalMerchantId }: { externalMerchantId: string },
							{ legalName }: { legalName: string },
						) => {
							merchants.push({ externalMerchantId, legalName });
							return { id: `merchant-${externalMerchantId}` };
						}),
				} as unknown as SimpayClient,
				reset,
			);
		return { merchants, provisioning, resets };
	}
	const email = () => `${crypto.randomUUID()}@example.test`;
	const merchantOf = async (id: string) =>
		(await prisma.company.findUniqueOrThrow({ where: { id } })).simpayMerchantId;

	test("the first owner opens the wallet of that company; the next ones do not", async () => {
		const [company, other] = [await create.company({ legalName: "Loja Ltda" }), await create.company()];
		await create.staff(other, "owner");
		const { merchants, provisioning } = setup();
		const input = { email: email(), password: "secret123" };
		const owner = await provisioning().execute(company, {
			...input,
			email: ` ${input.email.toUpperCase()} `,
		});
		expect(await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).toMatchObject({
			companyId: company.id,
			email: input.email,
			name: company.name,
			role: "owner",
		});
		await provisioning().execute(company, { email: email(), password: "secret123" });
		expect(merchants).toEqual([{ externalMerchantId: company.id, legalName: "Loja Ltda" }]);
		expect(await merchantOf(company.id)).toBe(`merchant-${company.id}`);
		expect(await merchantOf(other.id)).toBeNull();
	});

	test("after a provider failure the same owner resumes, without a second account", async () => {
		const company = await create.company();
		const { provisioning, resets } = setup();
		const input = { email: email() };
		for (const [reason, description] of [
			[new Error("Sem resposta"), "Sem resposta"],
			["down", undefined],
		])
			await expect(provisioning(failWith(reason)).execute(company, input)).rejects.toMatchObject({
				description,
				message: "WITHDRAWAL_PROVIDER_ERROR",
			});
		expect(await merchantOf(company.id)).toBeNull();
		await provisioning().execute(company, input);
		expect(await prisma.user.count({ where: { companyId: company.id } })).toBe(1);
		expect(await merchantOf(company.id)).toBe(`merchant-${company.id}`);
		expect(resets).toEqual([1, 2, 3].map(() => `${company.siteUrl}/reset-password`));
	});

	test("a company without a site sends the owner to the deployed one", async () => {
		const company = await create.company({ siteUrl: null });
		const { provisioning, resets } = setup();
		const owner = await create.staff(company, "owner", { name: null });
		expect(await provisioning().execute(company, { email: owner.email })).toMatchObject({
			id: owner.id,
			name: company.name,
		});
		expect(resets).toEqual([`${process.env.APP_URL}/reset-password`]);
	});

	test("the account of another company does not become an owner here", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const foreign = await create.staff(other, "owner");
		const { merchants, provisioning } = setup();
		await expect(provisioning().execute(company, { email: foreign.email })).rejects.toThrow("EMAIL_TAKEN");
		expect(merchants).toEqual([]);
		expect(await prisma.user.findUniqueOrThrow({ where: { id: foreign.id } })).toMatchObject({
			companyId: other.id,
		});
	});
});

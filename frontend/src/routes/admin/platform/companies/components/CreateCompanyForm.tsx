import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { CollapsibleFormSection } from "@/components/ui/CollapsibleFormSection";
import { Input } from "@/components/ui/input";
import { Label, RequiredMark } from "@/components/ui/label";
import { getCompaniesQueryKey, usePostCompanies } from "@/lib/api";

function slugify(value: string): string {
	return value
		.toLowerCase()
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

export function CreateCompanyForm() {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const [name, setName] = useState("");
	const [slug, setSlug] = useState("");
	const [slugEdited, setSlugEdited] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const hasData = useMemo(() => !!name || !!slug, [name, slug]);

	const { isPending, mutate } = usePostCompanies();

	const effectiveSlug = slugEdited ? slug : slugify(name);

	return (
		<form
			className="group flex flex-col gap-4 rounded-lg border border-border bg-card p-4 text-card-foreground sm:flex-row sm:items-end"
			onSubmit={event => {
				event.preventDefault();
				setError(null);
				mutate(
					{ data: { name, slug: effectiveSlug } },
					{
						onError: caught => {
							const code = (caught as { data?: { error?: string } }).data?.error;
							setError(
								code === "PACKAGE_NAME_TAKEN"
									? t("admin.companies.create.packageNameTaken")
									: caught.status === 409
										? t("admin.companies.create.slugTaken")
										: t("admin.companies.create.error"),
							);
						},
						onSuccess: async () => {
							setName("");
							setSlug("");
							setSlugEdited(false);
							await queryClient.invalidateQueries({ queryKey: getCompaniesQueryKey() });
						},
					},
				);
			}}
		>
			<Label className="flex-1">
				<span>
					{t("admin.companies.create.name")} <RequiredMark />
				</span>
				<Input
					onChange={event => setName(event.currentTarget.value)}
					placeholder={t("admin.companies.create.namePlaceholder")}
					required
					value={name}
				/>
			</Label>
			<CollapsibleFormSection className="sm:flex-1" expanded={hasData} visibleFrom="sm">
				<Label className="flex-1">
					{t("admin.companies.create.slug")}
					<Input
						onChange={event => {
							setSlugEdited(true);
							setSlug(event.currentTarget.value);
						}}
						placeholder={t("admin.companies.create.slugPlaceholder")}
						value={effectiveSlug}
					/>
				</Label>
			</CollapsibleFormSection>
			<Button disabled={isPending || !name} type="submit">
				{isPending ? t("admin.companies.create.submitting") : t("admin.companies.create.submit")}
			</Button>

			{error && <p className="text-destructive text-xs sm:w-full">{error}</p>}
		</form>
	);
}

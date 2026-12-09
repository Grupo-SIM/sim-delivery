import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { rememberAccessedUnit } from "@/lib/last-unit";
import { UnitStorePage } from "../components";
import { unitSearchSchema } from "../components/unit-search";

function UnitPage() {
	const { unitId } = Route.useParams();
	useEffect(() => rememberAccessedUnit(unitId), [unitId]);
	return <UnitStorePage unitSlug={unitId} />;
}

export const Route = createFileRoute("/_storefront/$unitId/")({ component: UnitPage, validateSearch: unitSearchSchema });

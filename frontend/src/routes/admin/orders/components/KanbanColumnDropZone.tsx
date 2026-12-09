import { useDroppable } from "@dnd-kit/core";
import type { ReactNode } from "react";

interface KanbanColumnDropZoneProps {
	children: ReactNode;
	status: string;
}

export function KanbanColumnDropZone({ children, status }: KanbanColumnDropZoneProps) {
	const { isOver, setNodeRef } = useDroppable({ id: status });

	return (
		<section
			className={`rounded-2xl border bg-muted/35 transition ${
				isOver ? "border-primary bg-primary/5" : "border-border"
			}`}
			ref={setNodeRef}
		>
			{children}
		</section>
	);
}

import type { ReactNode } from "react";

interface ModalFooterProps {
	children: ReactNode;
	className?: string;
}

/** Action row pinned to the bottom of a `Modal`; only the content above it scrolls. */
export function ModalFooter({ children, className = "" }: ModalFooterProps) {
	return (
		<div
			className={`sticky -bottom-5 z-10 -mx-5 mt-5 flex shrink-0 items-center justify-end gap-2 border-border/70 border-t bg-card px-5 pt-4 pb-5 sm:-bottom-7 sm:-mx-7 sm:px-7 sm:pb-7 ${className}`}
		>
			{children}
		</div>
	);
}

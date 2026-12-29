import { FocusScope } from "@radix-ui/react-focus-scope";
import type { ReactNode } from "react";

interface PopupFocusScopeProps {
	/** Moves the focus to the first field of the popup when it opens. */
	autoFocus?: boolean;
	/** The popup: one element that accepts a ref. */
	children: ReactNode;
}

/**
 * Lets a popup rendered in the body be used from inside a modal, which otherwise pulls the focus back from every field
 * outside itself. Closing the popup returns the focus to its trigger, unless the user already moved it.
 */
export function PopupFocusScope({ autoFocus = false, children }: PopupFocusScopeProps) {
	return (
		<FocusScope
			asChild
			onMountAutoFocus={event => {
				if (!autoFocus) event.preventDefault();
			}}
			onUnmountAutoFocus={event => {
				if (document.activeElement !== document.body) event.preventDefault();
			}}
		>
			{children}
		</FocusScope>
	);
}

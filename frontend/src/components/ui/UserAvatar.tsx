import { LuUser } from "react-icons/lu";
import { cn } from "@/lib/utils";

interface UserAvatarProps {
	className?: string;
	image?: string | null;
	name?: string | null;
}

function initials(name: string): string {
	const parts = name.trim().split(/\s+/).filter(Boolean);
	if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
	return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Round user picture; falls back to initials, then to a person icon when the user has no name. */
export function UserAvatar({ className, image, name }: UserAvatarProps) {
	if (image) return <img alt="" className={cn("rounded-full object-cover", className)} src={image} />;
	const hasName = Boolean(name?.trim());
	return (
		<span
			className={cn(
				"grid place-items-center rounded-full bg-primary font-semibold text-primary-foreground",
				className,
			)}
		>
			{hasName ? initials(name as string) : <LuUser className="size-1/2" />}
		</span>
	);
}

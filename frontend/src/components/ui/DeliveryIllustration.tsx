import { useLiveBranding } from "@/hooks/use-live-branding";
import { cdnResizedUrl } from "@/lib/media-url";

const PRIMARY = "var(--primary)";
const PRIMARY_DARK = "color-mix(in oklab, var(--primary) 55%, black)";
const SECONDARY = "var(--secondary)";
const SECONDARY_DARK = "color-mix(in oklab, var(--secondary) 85%, black)";
const ACCENT = "var(--accent)";
const NAVY = "color-mix(in oklab, var(--primary) 20%, black)";

/** Courier artwork follows the active company palette and shows its logo on the delivery bag. */
export function DeliveryIllustration({ className }: { className?: string }) {
	const { logoUrl } = useLiveBranding();

	return (
		<svg aria-hidden="true" className={className} viewBox="0 0 240 200">
			{/* speed lines */}
			<g strokeLinecap="round">
				<line x1="2" y1="118" x2="34" y2="118" stroke={ACCENT} strokeWidth="5" />
				<line x1="10" y1="134" x2="30" y2="134" stroke="#FFFFFF" strokeOpacity="0.55" strokeWidth="4" />
				<line x1="0" y1="150" x2="26" y2="150" stroke={SECONDARY} strokeWidth="5" />
			</g>
			{/* shadow */}
			<ellipse cx="138" cy="190" rx="86" ry="6" fill={PRIMARY_DARK} fillOpacity="0.45" />
			{/* wheels */}
			<circle cx="78" cy="166" r="23" fill={NAVY} />
			<circle cx="78" cy="166" r="9" fill="#D9DCEB" />
			<circle cx="196" cy="166" r="23" fill={NAVY} />
			<circle cx="196" cy="166" r="9" fill="#D9DCEB" />
			{/* bag */}
			<rect x="38" y="58" width="62" height="58" rx="9" fill={PRIMARY_DARK} />
			<rect x="42" y="62" width="54" height="50" rx="7" fill={PRIMARY} />
			<rect x="42" y="62" width="54" height="9" rx="4" fill={SECONDARY} />
			<rect x="50" y="114" width="40" height="6" rx="3" fill={NAVY} />
			{logoUrl && (
				<image href={cdnResizedUrl(logoUrl, 320)} x="46" y="74" width="46" height="36" preserveAspectRatio="xMidYMid meet" />
			)}
			{/* rear fairing */}
			<path d="M46 160 C 44 130, 66 118, 104 118 L 134 120 C 140 134, 138 150, 130 162 Z" fill="#FFFFFF" />
			<path d="M52 146 C 60 132, 80 128, 112 128 L 134 129" fill="none" stroke={PRIMARY} strokeWidth="6" strokeLinecap="round" />
			{/* floor */}
			<rect x="124" y="150" width="54" height="12" rx="5" fill="#FFFFFF" />
			{/* front shield */}
			<path d="M168 162 L 176 104 C 178 94, 190 92, 194 100 L 190 162 Z" fill="#FFFFFF" />
			<path d="M180 108 L 175 152" stroke={PRIMARY} strokeWidth="5" strokeLinecap="round" />
			{/* fender */}
			<path d="M174 156 C 180 140, 212 140, 220 158 Z" fill="#FFFFFF" />
			{/* handlebar and headlight */}
			<path d="M186 98 L 198 82" stroke={NAVY} strokeWidth="5" strokeLinecap="round" />
			<path d="M192 84 L 206 84" stroke={NAVY} strokeWidth="5" strokeLinecap="round" />
			<circle cx="198" cy="104" r="6" fill={SECONDARY} />
			{/* seat */}
			<rect x="82" y="108" width="56" height="12" rx="6" fill={NAVY} />
			{/* rider: leg */}
			<path d="M112 112 L 146 116 L 152 150" fill="none" stroke={NAVY} strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" />
			<ellipse cx="158" cy="152" rx="11" ry="6" fill={NAVY} />
			{/* torso */}
			<path d="M100 116 C 98 96, 104 76, 118 70 C 130 66, 138 74, 138 86 L 136 116 Z" fill={SECONDARY} />
			<path d="M106 112 C 106 96, 110 82, 120 76" fill="none" stroke={SECONDARY_DARK} strokeWidth="3" strokeLinecap="round" />
			{/* arm */}
			<path d="M126 80 L 160 98 L 194 86" fill="none" stroke={SECONDARY} strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
			<circle cx="196" cy="85" r="6" fill="#F2C29B" />
			{/* helmet */}
			<circle cx="128" cy="50" r="18" fill="#FFFFFF" />
			<path d="M112 44 C 116 34, 128 30, 138 34" fill="none" stroke={PRIMARY} strokeWidth="4" strokeLinecap="round" />
			<path d="M133 44 L 146 45 C 147 51, 145 57, 141 59 L 132 57 Z" fill={NAVY} />
		</svg>
	);
}

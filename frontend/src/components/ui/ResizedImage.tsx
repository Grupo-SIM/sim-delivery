import { type ImgHTMLAttributes, useState } from "react";
import { cdnResizedUrl } from "@/lib/media-url";

interface ResizedImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> {
	src: string;
	width: number;
}

/** `<img>` served from the resized CDN variant; falls back to the original file when the variant fails to load. */
export function ResizedImage({ alt = "", src, width, ...props }: ResizedImageProps) {
	const [failed, setFailed] = useState(false);

	return <img alt={alt} {...props} onError={() => setFailed(true)} src={failed ? src : cdnResizedUrl(src, width)} />;
}

import type { GetMediaGallery200 } from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import { defineDomain, type Wire } from "../domain";

export type GalleryItem = Wire<GetMediaGallery200["items"][number]>;

export function makeGalleryItem(changes: Partial<GalleryItem> = {}): GalleryItem {
	return {
		createdAt,
		id: "image",
		lastUsedAt: createdAt,
		url: "https://cdn.pedidos.aurora.test/media/bolo.png",
		usedBy: [{ context: null, name: "Bolo de rolo", type: "product" }],
		...changes,
	};
}

/** Extension each upload receives, by the type of the file. */
const extension = (sent: string) =>
	/Content-Type: application\/pdf/i.test(sent)
		? "pdf"
		: /Content-Type: (?:font|application)\//i.test(sent)
			? "woff2"
			: "png";

let uploads = 0;

const media = defineDomain(
	"media",
	() => ({
		/** Files removed: `logo/<file name>`. */
		deleted: [] as string[],
		gallery: [makeGalleryItem()],
	}),
	{
		"DELETE /media/{asset}/{filename}": ({ params }, state) => {
			state.deleted.push(`${params.asset}/${params.filename}`);
			return { ok: true };
		},
		"GET /media/gallery": ({ query }, state) => {
			const search = query.get("search")?.toLowerCase() ?? "";
			const found = state.gallery.filter(({ usedBy }) =>
				search ? usedBy.some(({ name }) => name.toLowerCase().includes(search)) : true,
			);
			const start = Number(query.get("cursor") ?? 0);
			const end = start + Number(query.get("limit") ?? 24);
			return { items: found.slice(start, end), nextCursor: end < found.length ? String(end) : null };
		},
		"POST /media/{asset}": ({ body }, _, { scenario }) => {
			const id = `00000000-0000-4000-8000-${String(++uploads).padStart(12, "0")}`;
			return { url: `https://cdn.${scenario.company.domain}/media/${id}.${extension(String(body))}` };
		},
	},
);
export default media;

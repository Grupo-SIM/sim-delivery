import { inflateRawSync } from "node:zlib";

/** Text of every file inside an .xlsx (a zip), by name. */
export function unzip(file: Buffer) {
	const files: Record<string, string> = {};
	let entry = file.indexOf("PK\x01\x02", 0, "latin1");
	while (entry >= 0) {
		const nameLength = file.readUInt16LE(entry + 28);
		const name = file.toString("utf8", entry + 46, entry + 46 + nameLength);
		const start = file.readUInt32LE(entry + 42);
		const data = start + 30 + file.readUInt16LE(start + 26) + file.readUInt16LE(start + 28);
		const bytes = file.subarray(data, data + file.readUInt32LE(entry + 20));
		files[name] = (file.readUInt16LE(entry + 10) === 8 ? inflateRawSync(bytes) : bytes).toString("utf8");
		entry = file.indexOf("PK\x01\x02", entry + 46 + nameLength, "latin1");
	}
	return files;
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&gt;": ">", "&lt;": "<", "&quot;": '"' };
const plain = (text: string) => text.replace(/&(?:amp|gt|lt|quot);/g, entity => ENTITIES[entity]!);

export type Row = (number | string | null)[];

/** Rows of each sheet, in the order of the workbook. Dates come as the number the spreadsheet keeps. */
export function readWorkbook(file: Buffer): Map<string, Row[]> {
	const files = unzip(file);
	const strings = [...files["xl/sharedStrings.xml"]!.matchAll(/<si>(.*?)<\/si>/gs)].map(([, item]) =>
		plain([...item!.matchAll(/<t[^>]*>(.*?)<\/t>/gs)].map(([, text]) => text).join("")),
	);
	const targets = new Map(
		[...files["xl/_rels/workbook.xml.rels"]!.matchAll(/<Relationship [^>]*>/g)].map(([tag]) => [
			/Id="([^"]+)"/.exec(tag)![1]!,
			/Target="([^"]+)"/.exec(tag)![1]!,
		]),
	);
	return new Map(
		[...files["xl/workbook.xml"]!.matchAll(/<sheet [^>]*>/g)].map(([tag]) => {
			const sheet = files[`xl/${targets.get(/r:id="([^"]+)"/.exec(tag)![1]!)}`]!;
			const rows = [...sheet.matchAll(/<row [^>]*?(?:\/>|>(.*?)<\/row>)/gs)].map(([, cells = ""]) => {
				const row: Row = [];
				for (const [, column, attributes, value] of cells.matchAll(
					/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>(?:<v>(.*?)<\/v>)?<\/c>)/gs,
				)) {
					const index = [...column!].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
					while (row.length < index) row.push(null);
					row.push(
						value === undefined
							? null
							: attributes!.includes('t="s"')
								? strings[Number(value)]!
								: Number(value),
					);
				}
				return row;
			});
			return [plain(/name="([^"]+)"/.exec(tag)![1]!), rows];
		}),
	);
}

/** The number a spreadsheet keeps for a wall clock time, such as `2026-07-01T00:30`. */
export const serialDate = (time: string) => new Date(`${time}Z`).getTime() / 86_400_000 + 25_569;

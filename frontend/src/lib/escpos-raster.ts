/** Printable width of an 80 mm thermal printer: 576 dots at 203 dpi. */
const PRINTER_DOTS = 576;
/** Rows per GS v 0 block; keeps each block within small printer buffers. */
const BAND_ROWS = 256;
const LUMINANCE_THRESHOLD = 160;

/** Renders the first page of a PDF to a monochrome ESC/POS raster job ending with a paper cut. */
export async function pdfToEscPos(pdf: Blob): Promise<Uint8Array> {
	const [pdfjs, { default: workerUrl }] = await Promise.all([
		import("pdfjs-dist"),
		import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
	]);
	pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

	const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await pdf.arrayBuffer()) });
	const document = await loadingTask.promise;
	try {
		const page = await document.getPage(1);
		const base = page.getViewport({ scale: 1 });
		const viewport = page.getViewport({ scale: PRINTER_DOTS / base.width });
		const width = PRINTER_DOTS;
		const height = Math.ceil(viewport.height);

		const canvas = globalThis.document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const context = canvas.getContext("2d", { willReadFrequently: true });
		if (!context) throw new Error("Canvas 2D context unavailable");
		context.fillStyle = "#fff";
		context.fillRect(0, 0, width, height);
		await page.render({ canvas, canvasContext: context, viewport }).promise;

		const { data } = context.getImageData(0, 0, width, height);
		const rowBytes = width / 8;
		const chunks: number[] = [0x1b, 0x40]; // ESC @ — reset

		for (let top = 0; top < height; top += BAND_ROWS) {
			const rows = Math.min(BAND_ROWS, height - top);
			// GS v 0 m xL xH yL yH d1…dk
			chunks.push(0x1d, 0x76, 0x30, 0, rowBytes & 0xff, rowBytes >> 8, rows & 0xff, rows >> 8);
			for (let y = top; y < top + rows; y++) {
				for (let xByte = 0; xByte < rowBytes; xByte++) {
					let byte = 0;
					for (let bit = 0; bit < 8; bit++) {
						const index = (y * width + xByte * 8 + bit) * 4;
						const luminance = data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114;
						if (data[index + 3] > 127 && luminance < LUMINANCE_THRESHOLD) byte |= 0x80 >> bit;
					}
					chunks.push(byte);
				}
			}
		}

		chunks.push(0x1b, 0x64, 4); // ESC d 4 — feed 4 lines
		chunks.push(0x1d, 0x56, 0x42, 0); // GS V B 0 — feed to cut position and partial cut
		return Uint8Array.from(chunks);
	} finally {
		await loadingTask.destroy();
	}
}

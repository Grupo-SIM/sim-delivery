/** Saves a blob as a file through a temporary link. */
export function downloadBlob(blob: Blob, fileName: string): void {
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");

	link.download = fileName;
	link.href = url;
	document.body.append(link);
	link.click();
	link.remove();
	URL.revokeObjectURL(url);
}

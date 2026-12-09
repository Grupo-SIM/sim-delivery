const CHIME_URL = "/sounds/receipt-bell.mp3";

let chime: HTMLAudioElement | undefined;

/** Plays the bell sound so staff notice a receipt was just printed automatically. Never throws. */
export function playReceiptChime() {
	try {
		chime ??= new Audio(CHIME_URL);
		chime.currentTime = 0;
		void chime.play().catch(error => console.error("Receipt chime failed", error));
	} catch (error) {
		console.error("Receipt chime failed", error);
	}
}

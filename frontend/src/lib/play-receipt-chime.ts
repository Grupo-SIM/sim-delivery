/** Two-note chime (E6 → A6) as [frequency Hz, start offset s]. */
const NOTES: ReadonlyArray<readonly [number, number]> = [
	[1318.51, 0],
	[1760, 0.16],
];
const NOTE_DURATION_S = 0.7;
const PEAK_GAIN = 0.25;

let context: AudioContext | undefined;

/** Plays a short chime so staff notice a receipt was just printed automatically. Never throws. */
export function playReceiptChime() {
	try {
		context ??= new AudioContext();
		const ctx = context;
		if (ctx.state === "suspended") void ctx.resume();

		for (const [frequency, offset] of NOTES) {
			const start = ctx.currentTime + offset;
			const oscillator = ctx.createOscillator();
			const gain = ctx.createGain();
			oscillator.type = "sine";
			oscillator.frequency.value = frequency;
			gain.gain.setValueAtTime(0.0001, start);
			gain.gain.exponentialRampToValueAtTime(PEAK_GAIN, start + 0.015);
			gain.gain.exponentialRampToValueAtTime(0.0001, start + NOTE_DURATION_S);
			oscillator.connect(gain).connect(ctx.destination);
			oscillator.start(start);
			oscillator.stop(start + NOTE_DURATION_S);
		}
	} catch (error) {
		console.error("Receipt chime failed", error);
	}
}

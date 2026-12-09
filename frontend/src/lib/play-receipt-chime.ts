/** Desk-bell partials as [frequency ratio, relative gain, decay seconds]; inharmonic ratios give the metallic ring. */
const PARTIALS: ReadonlyArray<readonly [number, number, number]> = [
	[1, 1, 1.4],
	[2.76, 0.55, 0.9],
	[5.4, 0.3, 0.55],
	[8.93, 0.15, 0.3],
];
const BASE_FREQUENCY_HZ = 2400;
const LOUDNESS = 0.3;

let context: AudioContext | undefined;

/** Plays a single restaurant/hotel desk-bell ding so staff notice a receipt was just printed automatically. Never throws. */
export function playReceiptChime() {
	try {
		context ??= new AudioContext();
		const ctx = context;
		if (ctx.state === "suspended") void ctx.resume();

		const start = ctx.currentTime;
		for (const [ratio, level, decay] of PARTIALS) {
			const oscillator = ctx.createOscillator();
			const gain = ctx.createGain();
			oscillator.type = "sine";
			oscillator.frequency.value = BASE_FREQUENCY_HZ * ratio;
			gain.gain.setValueAtTime(0.0001, start);
			gain.gain.exponentialRampToValueAtTime(LOUDNESS * level, start + 0.003);
			gain.gain.exponentialRampToValueAtTime(0.0001, start + decay);
			oscillator.connect(gain).connect(ctx.destination);
			oscillator.start(start);
			oscillator.stop(start + decay);
		}
	} catch (error) {
		console.error("Receipt chime failed", error);
	}
}

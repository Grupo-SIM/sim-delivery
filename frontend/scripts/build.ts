import { $ } from "bun";

await $`tsc -b`;
// Extra arguments go to Vite: the browser tests build to a folder of their own.
await $`vite build ${process.argv.slice(2)}`;

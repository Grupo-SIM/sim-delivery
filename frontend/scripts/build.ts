import { $ } from "bun";

await $`tsc -b`;
await $`vite build`;

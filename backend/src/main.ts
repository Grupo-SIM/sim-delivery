import { loadRuntimeDeployment } from "./shared/infra/runtime-deployment";
import { prisma } from "./shared/infra/sql";

// Auth, CORS, WhatsApp and the email theme read the company settings while they are imported, so the
// application is only imported after those settings are in place.
await loadRuntimeDeployment(prisma);
await import("./start");

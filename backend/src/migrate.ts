import { fileURLToPath } from "node:url";
import { PgStore } from "./store/pg.ts";

/**
 * Migrations as a deployable entrypoint: the container runs this before it serves, so a fresh database is
 * brought up to date on start instead of depending on an init script that only fires the first time a
 * volume is empty. Every file in `backend/migrations` applies in order and is idempotent by construction.
 */
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required to migrate");
  process.exit(1);
}
const dir = fileURLToPath(new URL("../migrations/", import.meta.url));
const applied = await PgStore.migrate(url, dir);
console.log(JSON.stringify({ migrated: applied }));

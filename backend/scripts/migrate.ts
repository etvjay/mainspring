import { PgStore } from "../src/store/pg.ts";

const url = process.env.DATABASE_URL ?? "postgres://milestone:milestone@localhost:5432/milestone";
const applied = await PgStore.migrate(url, new URL("../migrations/", import.meta.url).pathname);
console.log(JSON.stringify({ applied }));

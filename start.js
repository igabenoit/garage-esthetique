// Démarrage local : PostgreSQL si DATABASE_URL est défini, sinon une base PGlite dans ./.local-db
import { createApp } from "./server.js";
import { createPgDatabase, createPgliteDatabase, migrate } from "./db.js";

const db = process.env.DATABASE_URL ? createPgDatabase() : await createPgliteDatabase("./.local-db");
await migrate(db);
const port = Number(process.env.PORT || 3000);
createApp({ db }).listen(port, () => console.log(`Garage : http://localhost:${port}`));

import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { buildAuthOptions } from "./src/auth-options";

// The Better Auth CLI cannot reach a remote Cloudflare D1 database. It can,
// however, compare our plugin schema with an empty local SQLite database and
// print the SQL that D1 needs. We then apply that SQL with Wrangler.
const database = new DatabaseSync(":memory:");

export const auth = betterAuth(
  buildAuthOptions({
    database,
    baseURL: "http://localhost:8787",
    secret: "cli-only-placeholder-secret-32-chars",
    github: {
      clientId: "cli-only",
      clientSecret: "cli-only",
    },
  }),
);

export default auth;

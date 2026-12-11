import { betterAuth } from "better-auth";
import { buildAuthOptions } from "./auth-options";

// Secrets are injected by Wrangler, not hard-coded. BETTER_AUTH_URL is a normal
// variable; the other three are secrets in production.
export type AuthEnv = Env & {
  BETTER_AUTH_SECRET: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
};

export function createAuth(env: AuthEnv) {
  return betterAuth(
    buildAuthOptions({
      // D1 is passed straight to Better Auth. It stores users, sessions,
      // companies, memberships and registered OAuth clients here.
      database: env.AUTH_DB,
      d1: env.AUTH_DB,
      baseURL: env.BETTER_AUTH_URL,
      secret: env.BETTER_AUTH_SECRET,
      github: {
        clientId: env.GITHUB_CLIENT_ID,
        clientSecret: env.GITHUB_CLIENT_SECRET,
      },
    }),
  );
}

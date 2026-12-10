import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import type { BetterAuthOptions } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { getOrgAdapter, type OrganizationOptions } from "better-auth/plugins/organization";

// These are the settings the CLI and the Worker share. The CLI cannot reach a
// remote D1 database, so auth.config.ts gives it a local SQLite database with
// the same schema. The Worker gives it the real AUTH_DB binding instead.
export type AuthConfig = {
  database: NonNullable<BetterAuthOptions["database"]>;
  d1?: D1Database;
  baseURL: string;
  secret: string;
  github: {
    clientId: string;
    clientSecret: string;
  };
};

// Every user gets one personal company. Keeping organization creation off the
// public API stops a user from making extra companies by accident in this step.
const organizationOptions = {
  creatorRole: "admin",
  allowUserToCreateOrganization: false,
} satisfies OrganizationOptions;

// A Client ID Metadata Document is just a URL. We fetch it without following
// redirects, and refuse anything that is not HTTPS. The deployed Worker is the
// only place where ChatGPT's metadata document is expected to load.
//
// We check the status explicitly. With `redirect: "manual"` a redirect does not
// set Response.redirected, and following it would let a client move its
// metadata to another host after we checked the first URL. A 304 is different:
// it means the cached document is still current, so the CIMD plugin must see it
// and reuse that cached copy.
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export async function fetchClientMetadataResource(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(typeof input === "string" || input instanceof URL ? input.toString() : input.url);
  if (url.protocol !== "https:") throw new Error("Client metadata documents must use HTTPS.");

  const response = await fetch(url, { ...init, redirect: "manual" });
  if (REDIRECT_STATUSES.has(response.status)) {
    throw new Error(`Client metadata documents must not redirect (got HTTP ${response.status}).`);
  }
  return response;
}

// The company comes from the token, never from a tool argument. This claim is
// what the /mcp handler will read on every request in the next step.
async function resolveOrganizationId(d1: D1Database | undefined, userId: string, referenceId?: string) {
  if (!d1) return undefined;

  if (referenceId) {
    const chosen = await d1
      .prepare('SELECT "organizationId" FROM "member" WHERE "userId" = ? AND "organizationId" = ? LIMIT 1')
      .bind(userId, referenceId)
      .first<{ organizationId: string }>();
    if (chosen) return referenceId;
  }

  const first = await d1
    .prepare('SELECT "organizationId" FROM "member" WHERE "userId" = ? ORDER BY "createdAt" ASC LIMIT 1')
    .bind(userId)
    .first<{ organizationId: string }>();
  return first?.organizationId;
}

export function buildAuthOptions(config: AuthConfig): BetterAuthOptions {
  const baseURL = config.baseURL.replace(/\/$/, "");
  const resource = `${baseURL}/mcp`;

  return {
    appName: "Stockroom notes",
    baseURL,
    secret: config.secret,
    database: config.database,
    trustedOrigins: [baseURL],
    telemetry: { enabled: false },

    // Email and password is the fallback that makes local testing and the
    // automated tests easy. GitHub is the production-style sign-in button.
    emailAndPassword: { enabled: true },
    socialProviders: {
      github: {
        clientId: config.github.clientId,
        clientSecret: config.github.clientSecret,
      },
    },

    databaseHooks: {
      session: {
        create: {
          before: async (session, context) => {
            // A session is always created after the user exists. Make sure that
            // user has a company, then remember it on the session so OAuth can
            // read the choice from the signed-in session.
            if (!context) return;
            const adapter = context.context.adapter;
            const memberships = await adapter.findMany({
              model: "member",
              where: [{ field: "userId", value: session.userId }],
              limit: 1,
            });
            let activeOrganizationId = (session as { activeOrganizationId?: string }).activeOrganizationId;
            if (!activeOrganizationId) {
              activeOrganizationId = (memberships[0] as { organizationId?: string } | undefined)?.organizationId;
            }

            if (!activeOrganizationId) {
              const orgAdapter = getOrgAdapter(context.context, organizationOptions);
              const user = await context.context.internalAdapter.findUserById(session.userId);
              const label = user?.name?.trim() || user?.email?.split("@")[0] || "My";
              const company = await orgAdapter.createOrganization({
                organization: {
                  name: `${label}'s company`,
                  slug: `personal-${session.userId}`,
                  createdAt: new Date(),
                },
              });
              await orgAdapter.createMember({
                organizationId: company.id,
                userId: session.userId,
                role: "admin",
              });
              activeOrganizationId = company.id;
            }

            return { data: { ...session, activeOrganizationId } };
          },
        },
      },
    },

    plugins: [
      organization(organizationOptions),

      // The JWT plugin signs the access tokens the MCP client sends back. The
      // mcp() plugin below is the OAuth server, so we do not add oauthProvider().
      jwt(),

      mcp({
        resource,
        loginPage: "/login",
        consentPage: "/consent",

        // The client belongs to the user's active company. This is safe to use
        // as a hint, but customAccessTokenClaims still checks the membership.
        clientReference: ({ session }) => (session as { activeOrganizationId?: string } | undefined)?.activeOrganizationId,

        // CIMD is the preferred client registration in the 2026-07-28 spec.
        // Dynamic Client Registration stays enabled for clients that still use
        // it, restricted to this one resource and the default scopes.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultResources: [resource],
        clientRegistrationAllowedResources: [resource],

        customAccessTokenClaims: async ({ user, referenceId }) => {
          if (!user) return {};
          const organizationId = await resolveOrganizationId(config.d1, user.id, referenceId);
          if (!organizationId) throw new Error("This user does not belong to a company.");
          return { orgId: organizationId };
        },
      }),

      cimd({
        fetchClientMetadataResource,
        metadataProfile: "mcp-2026-07-28",
      }),
    ],
  };
}

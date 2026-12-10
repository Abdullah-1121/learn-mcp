# Step 04: Auth + D1 — Notes

**Live MCP URL:** https://learn-mcp-step-04.abdxaka.workers.dev/mcp
**Local MCP URL:** http://localhost:8787/mcp

Status: deployed on 4 Dec 2026. Production secrets are set. Next: test it in Claude and ChatGPT, save screenshots, rotate the exposed GitHub secret/token, then review, commit, tag and record the defence video.

## What I built

The step 3 notes server, now behind a real OAuth sign-in and split by company and user:

| Part | What it does |
| --- | --- |
| Better Auth | Handles sign-up and sign-in. Email/password is the local fallback; GitHub OAuth is the production-style button. |
| D1 (`AUTH_DB`) | Stores auth data only: users, sessions, OAuth clients and tokens, companies (`organization`), memberships (`member`) and signing keys (`jwks`). |
| Organization plugin | Every user gets one personal company (`<name>'s company`, slug `personal-<userId>`) and is its `admin`. |
| MCP OAuth | `@better-auth/mcp` turns the Worker into the OAuth authorization server for `/mcp`, with discovery metadata, dynamic client registration and CIMD support. |
| Login and consent pages | Minimal built-in pages at `/login` and `/consent`. The consent page shows the client and the scopes it asks for. |
| Protected `/mcp` | Every request must carry a valid bearer token. Missing or bad tokens get a 401 with a `WWW-Authenticate` header pointing at the protected-resource metadata. |
| Per-user notes | KV keys are `org:<orgId>:user:<userId>:note:<noteId>`. Tools only read and list the caller's own prefix. |
| Admin tool | `list_company_members` returns the caller's company members, but only when the caller's current role is `admin`. |

## How sign-in works, in plain English

1. The MCP client opens `/mcp` without a token and gets a 401. The response says where the protected-resource metadata lives.
2. The client reads the metadata, finds the authorization server at `/api/auth`, and registers itself (or identifies itself with a Client ID Metadata Document).
3. The client opens the authorization page. Better Auth sends the user to `/login`.
4. After sign-in, `/consent` asks the user to allow the client. The user presses **Allow**.
5. Better Auth redirects back to the client with a one-time code. The client exchanges the code (plus its PKCE verifier) for a short-lived access token.
6. The client sends `Authorization: Bearer <token>` on every `/mcp` request.

The token is checked for signature, issuer, audience, expiry and a client (`azp`) claim. Then the server trusts only the token's `sub` (user) and `orgId` (company). It does **not** trust a company or user ID sent as a tool argument.

## Tenant isolation decision

**The company and user come only from the verified token. They are never tool arguments.**

- `requireMcpAuth` verifies the JWT and gives the handler its claims.
- The handler reads `sub` and `orgId` from those claims.
- Before the MCP server runs, it re-reads the user's role from D1's `member` table. If the row is gone, the request gets a 403. If the role changed, the next request sees the new role immediately.
- Every KV key starts with `org:<orgId>:user:<userId>:note:`. `list_notes` and the `note://` resource list only that prefix, so another user or company cannot guess, read or list it.
- `list_company_members` checks the fresh role from D1, not a role copied into the token. A normal member gets a clear "admin only" error.

The automated tests prove the important cases: another tenant cannot list or read a note, a member is denied the admin tool, and demoting an admin in D1 takes effect on the next request with the same token.

## One change I made (for the defence video)

The Step 04 security review (prompt 8) says our Client ID Metadata Document fetcher must refuse redirects but allow `304 Not Modified`. Our first version fetched with `redirect: "manual"` and returned whatever came back. That is not the same as refusing a redirect: the CIMD plugin would see a 3xx and reject it, but the safety rule was implicit and untested.

I made the rule explicit: `fetchClientMetadataResource` now throws for 301, 302, 303, 307 and 308, still returns 304 so the plugin can reuse its cached copy, and still refuses anything that is not HTTPS. I added a test for each redirect status, a 304 test and an HTTP test. This stops a client from moving its metadata document to a different host after we checked the first URL.

## Tools

| Tool | Who can use it | What it does |
| --- | --- | --- |
| `list_notes` | Any signed-in member | Lists only that user's notes in that company, with paging. |
| `get_note` | Any signed-in member | Reads one note by id, but only inside the caller's prefix. |
| `create_note` | Any signed-in member | Creates a note in the caller's prefix; still asks before saving a likely duplicate. |
| `delete_note` | Any signed-in member | Deletes one note from the caller's prefix. |
| `list_company_members` | Admin only | Lists members of the caller's company with their roles. |

## Tests

`npm test` runs **21 tests** (14 MCP/notes/auth tests + 7 CIMD tests).

The MCP tests seed real D1 users, companies and members, sign real JWTs with Better Auth's signing key, and send them as bearer tokens. They cover:

- `/mcp` returns 401 without a token and advertises the protected-resource metadata.
- The step 3 note tests still pass for an authenticated user.
- A different user/company cannot list or read another tenant's note.
- A member is denied `list_company_members`; an admin is allowed.
- Demoting an admin in D1 changes the result on the next request with the same token.
- CIMD fetching refuses 301, 302, 303, 307 and 308; allows 304; refuses non-HTTPS URLs.

`npm run typecheck` passes.

## Local verification

I ran the real local OAuth flow against `npm run dev`, not just the tests:

1. Dynamic client registration returned a public client (no client secret).
2. A new email/password user signed up and got a session cookie.
3. `/api/auth/oauth2/authorize` redirected to `/consent`.
4. Consent with the correct `Origin` returned the client redirect with a code.
5. The token endpoint exchanged the code and PKCE verifier for a bearer token.
6. `tools/list`, `create_note`, `list_notes` and `list_company_members` all worked over `/mcp` with that token.

The local D1 now has a few throwaway `local-check-...@example.com` users from this verification. They are local only and will not be deployed.

## Production verification

The Worker is live at `https://learn-mcp-step-04.abdxaka.workers.dev`.

- `/mcp` without a token returns **401** and advertises `resource_metadata="https://learn-mcp-step-04.abdxaka.workers.dev/.well-known/oauth-protected-resource/mcp"`.
- The protected-resource metadata advertises `https://learn-mcp-step-04.abdxaka.workers.dev/mcp` and the auth server `https://learn-mcp-step-04.abdxaka.workers.dev/api/auth`.
- The auth-server metadata advertises issuer `https://learn-mcp-step-04.abdxaka.workers.dev/api/auth` and the production authorize, token and registration endpoints.
- `/login` and `/consent` return 200, and `/api/auth/get-session` returns 200, so Better Auth loaded with the production secrets.
- The GitHub sign-in endpoint returned a GitHub authorize URL with `redirect_uri=https://learn-mcp-step-04.abdxaka.workers.dev/api/auth/callback/github`, so the OAuth app and production callback agree.
- The production GitHub callback is registered as `https://learn-mcp-step-04.abdxaka.workers.dev/api/auth/callback/github`.

Still to verify in the real clients: Claude and ChatGPT sign-in and note creation.

## Security review

- **Token validation:** signature, issuer, audience (`<baseURL>/mcp`), expiry and `azp` are checked by `requireMcpAuth`; membership and role are re-read from D1 on every request.
- **Redirect URIs:** dynamic registration is open because MCP clients need it, but it is limited to this one resource and the default scopes. Better Auth validates redirect URIs; native clients can use only the exact loopback hosts. Production should use HTTPS callbacks.
- **Secrets:** `.dev.vars` is local only and git-ignored. Production uses `wrangler secret put`; `.dev.vars.example` contains placeholders only. No secret is in git or `wrangler.jsonc`.
- **CORS / origins:** Better Auth's trusted origin is the Worker's own base URL. The consent request also requires the correct `Origin`.
- **CIMD fetcher:** HTTPS only, redirects refused explicitly, 304 allowed. Tests cover each status. The Worker cannot reach private network addresses through `fetch`, which limits SSRF risk.
- **Dependency audit:** `npm audit` reports 0 vulnerabilities after updating `@cloudflare/vitest-plugin` to 1.10.3 and running `npm audit fix`.

## Still to do

- Test `https://learn-mcp-step-04.abdxaka.workers.dev/mcp` in Claude and ChatGPT: sign in with GitHub (or email/password), allow access, create a note, and list it.
- Save `claude.png` and `chatgpt.png` in this folder.
- Rotate the GitHub OAuth secret that was exposed in chat, then update `.dev.vars` and the production secret with `wrangler secret put`. Revoke the old GitHub token and write the new one to `~/.config/opencode/github-token` when I want GitHub MCP back.
- Review and commit in GitHub Desktop, then tag `step-04-done`.
- Record the project defence video: one tool end to end, one tenant-isolation decision, one change I made.
- Submit/update the form with the live URL.

## Defence video outline

1. **It works:** show the live `/mcp` URL, sign in, list tools, create and read a note.
2. **One tool end to end:** `create_note` → validate with Zod → build the key from the token's `orgId` and `userId` → save to KV → return structured content; then `list_notes` shows it.
3. **One tenant-isolation decision:** `orgId`/`userId` come only from the verified token, never from a tool argument; the role is re-read from D1 per request; another tenant cannot read or list the note.
4. **One change I made:** the CIMD fetcher now refuses redirects explicitly and lets 304 through, with a test for every status.

## Reflection

- **What I learned:** how an MCP client signs in through OAuth, why the access token's claims are the only safe source of the company and user, and why the server must still re-check the role in D1.
- **What was hard and how I got past it:** the tests first failed with `401 invalid access token` because Better Auth signs tokens with the `/api/auth` issuer while my test token used the plain base URL; I compared the token claims with the auth context and fixed the issuer.
- **What I will learn next on my own:** how Neon and row-level security enforce the same tenant boundary in the business database, starting with Step 05.

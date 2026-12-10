import "../src/zod";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchClientMetadataResource } from "../src/auth-options";

// A Client ID Metadata Document is a URL the client controls. These tests pin
// the two security rules in our own fetcher: HTTPS only, and no redirects.
const CLIENT_URL = "https://client.example/oauth/client.json";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CIMD client metadata fetch", () => {
  it.each([301, 302, 303, 307, 308])("refuses an HTTP %i redirect", async (status) => {
    const fakeFetch = vi.fn(async () => new Response(null, { status, headers: { Location: "https://evil.example/metadata.json" } }));
    vi.stubGlobal("fetch", fakeFetch);

    await expect(fetchClientMetadataResource(CLIENT_URL)).rejects.toThrow(`HTTP ${status}`);
    expect(fakeFetch).toHaveBeenCalledWith(new URL(CLIENT_URL), expect.objectContaining({ redirect: "manual" }));
  });

  it("lets 304 Not Modified through, so the CIMD plugin can reuse its cached copy", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 304 })));

    const response = await fetchClientMetadataResource(CLIENT_URL);
    expect(response.status).toBe(304);
  });

  it("refuses a non-HTTPS URL before making any request", async () => {
    const fakeFetch = vi.fn();
    vi.stubGlobal("fetch", fakeFetch);

    await expect(fetchClientMetadataResource("http://client.example/oauth/client.json")).rejects.toThrow("HTTPS");
    expect(fakeFetch).not.toHaveBeenCalled();
  });
});

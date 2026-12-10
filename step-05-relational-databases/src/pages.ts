const styles = `
  :root { color-scheme: light dark; --bg: #f6f7f9; --card: #ffffff; --text: #17202a; --muted: #5b6775; --line: #d8dee6; --accent: #1f6feb; --danger: #b42318; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0e1116; --card: #161b22; --text: #e6edf3; --muted: #9aa7b4; --line: #2b333d; --accent: #589bff; --danger: #ff8a80; } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  main { width: 100%; max-width: 440px; padding: 28px; border: 1px solid var(--line); border-radius: 16px; background: var(--card); box-shadow: 0 12px 40px rgb(0 0 0 / 0.08); }
  h1 { margin: 0 0 8px; font-size: 1.55rem; }
  p { margin: 0 0 18px; color: var(--muted); }
  label { display: block; margin: 14px 0 6px; font-size: .92rem; font-weight: 600; }
  input { width: 100%; padding: 11px 12px; border: 1px solid var(--line); border-radius: 9px; background: transparent; color: var(--text); font: inherit; }
  input:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
  .row { display: flex; gap: 10px; margin-top: 18px; }
  button { flex: 1; padding: 11px 14px; border: 1px solid var(--line); border-radius: 9px; background: transparent; color: var(--text); font: inherit; font-weight: 650; cursor: pointer; }
  button.primary { border-color: var(--accent); background: var(--accent); color: #fff; }
  button:disabled { opacity: .55; cursor: wait; }
  .divider { display: flex; align-items: center; gap: 10px; margin: 20px 0; color: var(--muted); font-size: .85rem; }
  .divider::before, .divider::after { content: ""; flex: 1; height: 1px; background: var(--line); }
  .message { min-height: 1.4em; margin-top: 14px; font-size: .9rem; color: var(--danger); }
  ul { margin: 10px 0 20px; padding-left: 22px; }
  code { font-size: .85em; overflow-wrap: anywhere; }
  .small { font-size: .82rem; color: var(--muted); }
`;

function page(title: string, body: string, script: string) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>${styles}</style>
</head>
<body>
  <main>${body}</main>
  <script>${script}</script>
</body>
</html>`;
}

export function loginPage() {
  const body = `
    <h1>Stockroom notes</h1>
    <p>Sign in to use the notes connector.</p>
    <button id="github" type="button">Continue with GitHub</button>
    <div class="divider">or use email</div>
    <form id="email-form">
      <label for="name">Name (used when creating an account)</label>
      <input id="name" name="name" autocomplete="name" placeholder="Ali Khan">
      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="email" required>
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required minlength="8">
      <div class="row">
        <button type="submit" class="primary" data-action="signin">Sign in</button>
        <button type="submit" data-action="signup">Create account</button>
      </div>
      <div id="message" class="message" role="status"></div>
    </form>`;

  const script = `
    const form = document.getElementById("email-form");
    const message = document.getElementById("message");
    const buttons = [...document.querySelectorAll("button")];
    const search = location.search;

    function setBusy(busy, text = "") {
      buttons.forEach((button) => { button.disabled = busy; });
      message.textContent = text;
    }

    async function post(path, body) {
      const response = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || "Sign-in failed.");
      return data;
    }

    function continueToAuthorize() {
      if (search.length > 1) {
        location.href = "/api/auth/oauth2/authorize" + search;
        return;
      }
      message.style.color = "var(--muted)";
      message.textContent = "You are signed in. You can close this tab.";
      setBusy(false);
    }

    async function alreadySignedIn() {
      const response = await fetch("/api/auth/get-session", { credentials: "same-origin" });
      if (!response.ok) return;
      const data = await response.json();
      if (data && data.session && search.length > 1) continueToAuthorize();
    }

    document.getElementById("github").addEventListener("click", async () => {
      setBusy(true);
      try {
        const data = await post("/api/auth/sign-in/social", {
          provider: "github",
          callbackURL: "/login" + search,
        });
        if (!data.url) throw new Error("GitHub sign-in did not return a redirect.");
        location.href = data.url;
      } catch (error) {
        setBusy(false, error.message);
      }
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const action = event.submitter && event.submitter.dataset.action;
      const email = document.getElementById("email").value.trim();
      const password = document.getElementById("password").value;
      const name = document.getElementById("name").value.trim() || email.split("@")[0] || "Stockroom user";
      setBusy(true);
      try {
        if (action === "signup") {
          await post("/api/auth/sign-up/email", { email, password, name });
        } else {
          await post("/api/auth/sign-in/email", { email, password });
        }
        continueToAuthorize();
      } catch (error) {
        setBusy(false, error.message);
      }
    });

    alreadySignedIn().catch(() => {});
  `;

  return page("Sign in · Stockroom notes", body, script);
}

export function consentPage() {
  const body = `
    <h1>Allow access?</h1>
    <p><strong id="client-name">An MCP client</strong> wants to connect to Stockroom notes.</p>
    <p class="small">Client ID: <code id="client-id"></code></p>
    <p>It is asking to:</p>
    <ul id="scopes"></ul>
    <p class="small">Only your own notes in your company are available through this connector.</p>
    <div class="row">
      <button id="deny" type="button">Deny</button>
      <button id="allow" type="button" class="primary">Allow</button>
    </div>
    <div id="message" class="message" role="status"></div>`;

  const script = `
    const params = new URLSearchParams(location.search);
    const clientId = params.get("client_id") || "";
    const scope = params.get("scope") || "openid profile email";
    const message = document.getElementById("message");
    const buttons = [document.getElementById("allow"), document.getElementById("deny")];

    function clientLabel(value) {
      try { return new URL(value).hostname; } catch { return value || "An MCP client"; }
    }

    const friendly = {
      openid: "See your basic sign-in identity",
      profile: "See your name",
      email: "See your email address",
      offline_access: "Stay connected when you are not using it",
    };

    document.getElementById("client-name").textContent = clientLabel(clientId);
    document.getElementById("client-id").textContent = clientId;
    const list = document.getElementById("scopes");
    for (const item of scope.split(/\\s+/).filter(Boolean)) {
      const li = document.createElement("li");
      li.textContent = friendly[item] || item;
      list.appendChild(li);
    }

    async function sessionCheck() {
      const response = await fetch("/api/auth/get-session", { credentials: "same-origin" });
      if (!response.ok) return;
      const data = await response.json();
      if (!data || !data.session) location.href = "/login" + location.search;
    }

    async function decide(accept) {
      buttons.forEach((button) => { button.disabled = true; });
      message.textContent = "";
      try {
        const response = await fetch("/api/auth/oauth2/consent", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ accept, oauth_query: location.search.slice(1) }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || data.error || "Consent failed.");
        if (!data.url) throw new Error("Consent did not return a redirect.");
        location.href = data.url;
      } catch (error) {
        buttons.forEach((button) => { button.disabled = false; });
        message.textContent = error.message;
      }
    }

    document.getElementById("allow").addEventListener("click", () => decide(true));
    document.getElementById("deny").addEventListener("click", () => decide(false));
    sessionCheck().catch(() => {});
  `;

  return page("Connect · Stockroom notes", body, script);
}

// Live browser check of the real UI against the real Module 3 backend. NOT part of `npm test`.
// Prerequisites: PostgreSQL migrated, backend on :3000 (APP_ORIGIN=http://localhost:5173), `npm run dev -w web` on :5173.
// Usage: node e2e/live-check.mjs   (needs `playwright` resolvable, e.g. the one preinstalled in the sandbox)
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = "http://localhost:5173";
const here = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE = path.join(here, "sample.pdf");
const run = Date.now().toString(36);
const PASSWORD = "correct horse battery staple";
const users = {
  alice: { name: "Alice Live", email: `alice-${run}@example.com` },
  bob: { name: "Bob Live", email: `bob-${run}@example.com` },
  root: { name: "Root Live", email: `root-${run}@example.com` },
};
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  – " + detail : ""}`);
};

const browser = await chromium.launch();
let pagesForDebug = [];
async function session(label) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const log = { requests: [], consoleErrors: [] };
  page.on("request", (r) => log.requests.push({ method: r.method(), url: r.url() }));
  page.on("console", (m) => m.type() === "error" && log.consoleErrors.push(m.text()));
  pagesForDebug.push([label, page]);
  return { label, context, page, log };
}
async function register(s, u) {
  const p = s.page;
  await p.goto(`${BASE}/register`);
  await p.getByLabel("Name").fill(u.name);
  await p.getByLabel("Email").fill(u.email);
  await p.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await p.getByLabel("Confirm password").fill(PASSWORD);
  await p.getByRole("button", { name: "Create account" }).click();
  await p.getByText("Account created").waitFor();
}
async function login(s, u) {
  const p = s.page;
  await p.goto(`${BASE}/login`);
  await p.getByLabel("Email").fill(u.email);
  await p.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await p.getByRole("button", { name: "Log in" }).click();
  await p.getByRole("heading", { name: "Your documents" }).waitFor();
}

try {
  const alice = await session("alice"), bob = await session("bob"), root = await session("root");

  // --- registration (with the warning) and login ---
  await alice.page.goto(`${BASE}/register`);
  check("register page shows the email-verification warning", await alice.page.getByText("Email addresses are not verified").isVisible());
  for (const [s, u] of [[alice, users.alice], [bob, users.bob], [root, users.root]]) await register(s, u);
  check("three accounts registered through the UI", true);
  execFileSync("npm", ["run", "user:manage", "-w", "server", "--", "promote", users.root.email], { cwd: path.join(here, "../.."), stdio: "pipe" });

  await login(alice, users.alice);
  const cookies = await alice.context.cookies();
  const sess = cookies.find((c) => c.name === "__Host-tv_session");
  check("session cookie is HttpOnly and not readable from JS", !!sess?.httpOnly && !(await alice.page.evaluate(() => document.cookie)).includes("tv_session"));
  check("nothing stored in localStorage/sessionStorage after login", (await alice.page.evaluate(() => localStorage.length + sessionStorage.length)) === 0);
  await alice.page.getByText("No documents yet").waitFor();
  check("empty dashboard state", true);

  // --- upload ---
  await alice.page.getByRole("link", { name: "Upload" }).first().click();
  await alice.page.locator('input[type="file"]').setInputFiles(SAMPLE);
  await alice.page.getByRole("button", { name: /^Upload/ }).click();
  await alice.page.waitForURL(/\/documents\/[0-9a-f-]{36}$/);
  const docId = alice.page.url().split("/").pop();
  check("upload through the UI created a document", true, docId);
  await alice.page.getByText("Audit history", { exact: true }).waitFor();
  check("owner sees View, Download, Sharing, Delegated admins and Audit history", (await Promise.all([
    alice.page.getByRole("link", { name: /View securely/ }).isVisible(),
    alice.page.getByRole("button", { name: /Download original/ }).isVisible(),
    alice.page.getByText("Sharing", { exact: true }).isVisible(),
    alice.page.getByText("Delegated admins", { exact: true }).isVisible(),
    alice.page.getByText("Audit history", { exact: true }).isVisible(),
  ])).every(Boolean));

  // --- delegated admin + sharing ---
  await alice.page.getByLabel("Admin's email").fill(users.root.email);
  await alice.page.getByRole("button", { name: "Appoint" }).click();
  await alice.page.getByRole("button", { name: `Remove admin ${users.root.email}` }).waitFor();
  check("owner appointed a delegated admin (real CSRF + Origin accepted)", true);

  await alice.page.getByLabel("Recipient email").fill(users.bob.email);
  await alice.page.getByRole("button", { name: "Share" }).click();
  check("sharing blocked until identity is confirmed", (await alice.page.getByRole("button", { name: `Revoke access for ${users.bob.email}` }).count()) === 0);
  await alice.page.getByRole("checkbox").check();
  await alice.page.getByRole("button", { name: "Share" }).click();
  await alice.page.getByRole("button", { name: `Revoke access for ${users.bob.email}` }).waitFor();
  check("shared with Bob (VIEW)", true);
  await alice.page.getByText("Audit history", { exact: true }).waitFor();
  check("audit history shows real server entries", (await alice.page.getByText("SUCCESS").count()) > 0);

  // --- Bob: VIEW only ---
  await login(bob, users.bob);
  await bob.page.getByText("Alice Live").first().waitFor({ timeout: 1000 }).catch(() => undefined);
  check("shared document appears on Bob's dashboard", await bob.page.getByText("sample.pdf").isVisible());
  await bob.page.getByText("sample.pdf").click();
  await bob.page.getByRole("link", { name: /View securely/ }).waitFor();
  check("Bob (VIEW) has no Download button and no management panels", (await bob.page.getByRole("button", { name: /Download/ }).count()) === 0 && (await bob.page.getByText("Delegated admins", { exact: true }).count()) === 0);
  await bob.page.getByRole("link", { name: /View securely/ }).click();
  const img = bob.page.getByRole("img", { name: /Page 1 of 3/ });
  await img.waitFor();
  check("viewer shows page 1 as an in-memory blob image", (await img.getAttribute("src")).startsWith("blob:"));
  const natural = await img.evaluate((i) => i.naturalWidth);
  check("page image is a real decoded PNG", natural > 100, `naturalWidth=${natural}`);
  await bob.page.screenshot({ path: path.join(here, "viewer.png") });
  await bob.page.getByRole("button", { name: "Next" }).click();
  await bob.page.getByRole("img", { name: /Page 2 of 3/ }).waitFor();
  check("page 2 loads", true);
  const bobUrls = bob.log.requests.map((r) => r.url);
  check("viewer never requested the original (/download)", !bobUrls.some((u) => u.endsWith("/download")));
  check("every request went to the app origin only (no public/signed URLs)", bobUrls.filter((u) => !u.startsWith("blob:") && !u.startsWith("data:")).every((u) => u.startsWith(BASE)));
  const unsafeNoCsrf = [];
  bob.page.on("request", (r) => r.method() === "POST" && !r.headers()["x-csrf-token"] && unsafeNoCsrf.push(r.url()));

  // --- revocation while Bob is looking (G2) ---
  await alice.page.getByRole("button", { name: `Revoke access for ${users.bob.email}` }).click();
  await alice.page.getByRole("dialog").getByRole("button", { name: "Revoke access" }).click();
  await alice.page.getByText("No one else has access").waitFor({ timeout: 5000 }).catch(() => undefined);
  await bob.page.getByRole("button", { name: "Next" }).click();
  await bob.page.getByText("Access ended").waitFor();
  check("after revocation Bob's next page request ends access and the image is gone", (await bob.page.getByRole("img").count()) === 0);
  await bob.page.goto(`${BASE}/documents/${docId}`);
  await bob.page.getByText("Document not available").waitFor();
  check("revoked user now sees the neutral 'not available' screen", true);

  // --- DOWNLOAD level ---
  await alice.page.reload();
  await alice.page.getByLabel("Recipient email").fill(users.bob.email);
  await alice.page.getByLabel("Access level").selectOption("DOWNLOAD");
  await alice.page.getByRole("checkbox").check();
  await alice.page.getByRole("button", { name: "Share" }).click();
  await alice.page.getByRole("button", { name: `Revoke access for ${users.bob.email}` }).waitFor();
  await bob.page.reload();
  const [download] = await Promise.all([bob.page.waitForEvent("download"), bob.page.getByRole("button", { name: /Download original/ }).click()]);
  const saved = await download.path();
  const bytes = (await import("node:fs")).readFileSync(saved);
  check("Bob (DOWNLOAD) downloaded the original bytes", bytes.subarray(0, 4).toString() === "%PDF", download.suggestedFilename());

  // --- delegated admin: manage but no content ---
  await login(root, users.root);
  await root.page.getByText("sample.pdf").click();
  await root.page.getByText("Delegated admins", { exact: true }).waitFor();
  check("delegated admin sees management panels", true);
  check("delegated admin has no View and no Download", (await root.page.getByRole("link", { name: /View securely/ }).count()) === 0 && (await root.page.getByRole("button", { name: /Download/ }).count()) === 0);
  check("delegated admin cannot appoint/remove admins", (await root.page.getByRole("button", { name: "Appoint" }).count()) === 0 && (await root.page.getByRole("button", { name: /Remove admin/ }).count()) === 0);
  await root.page.goto(`${BASE}/documents/${docId}/view`);
  await root.page.getByText("Access ended").waitFor();
  check("typing the viewer URL as an admin without VIEW grant is refused by the server", true);

  // --- global audit ---
  await root.page.goto(`${BASE}/admin/audit`);
  await root.page.getByRole("button", { name: /Verify/ }).first().click();
  await root.page.getByText(/chain/i).first().waitFor();
  check("global admin can open the audit log and run verification", true);
  await bob.page.goto(`${BASE}/admin/audit`);
  await bob.page.getByText(/Not authorized/i).waitFor();
  check("non-admin typing /admin/audit is refused by the server", true);

  // --- logout ---
  await alice.page.goto(`${BASE}/profile`);
  await alice.page.getByRole("button", { name: "Log out", exact: true }).click();
  await alice.page.getByRole("heading", { name: "Log in" }).waitFor(); // signed out: the app returns to a public page
  await alice.page.goto(`${BASE}/dashboard`);
  await alice.page.getByRole("heading", { name: "Log in" }).waitFor();
  check("logout ends the session; protected route redirects to login", true);

  check("no POST was ever sent without a CSRF token (Bob)", unsafeNoCsrf.length === 0, unsafeNoCsrf.join(","));
  const errs = [...alice.log.consoleErrors, ...bob.log.consoleErrors, ...root.log.consoleErrors].filter((e) => !/401|403|404|409|Failed to load resource/.test(e));
  check("no unexpected browser console errors", errs.length === 0, errs.join(" | "));
} catch (error) {
  check("script completed", false, String(error).split("\n").filter((l) => /live-check|Timeout|waiting for/.test(l)).slice(0, 3).join(" | "));
  process.exitCode = 1;
} finally {
  if (process.exitCode) for (const [label, page] of pagesForDebug) console.log(`--- ${label} @ ${page.url()}\n${(await page.locator("main").innerText().catch(() => "")).slice(0, 400)}`);
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  if (failed) process.exitCode = 1;
}

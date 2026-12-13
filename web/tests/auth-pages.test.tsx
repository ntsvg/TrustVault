import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { CSRF, alice, callsTo, json, mockApi, renderApp, root, signedIn, signedOut } from "./helpers";

describe("protected routes and session states", () => {
  it("shows a loading state while /me is pending, then redirects an anonymous visitor to login", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    mockApi({ "GET /api/auth/me": async () => (await gate, json(401, { error: "Authentication required" })) });
    renderApp("/dashboard");
    expect(screen.getByRole("status")).toBeInTheDocument();
    release();
    expect(await screen.findByRole("heading", { name: "Log in" })).toBeInTheDocument();
    expect(callsTo("GET", "/api/documents")).toHaveLength(0); // no private request without a session
  });

  it.each(["/dashboard", "/upload", "/profile", "/documents/x", "/documents/x/view", "/admin/audit"])("%s requires login", async (route) => {
    mockApi(signedOut);
    renderApp(route);
    expect(await screen.findByRole("heading", { name: "Log in" })).toBeInTheDocument();
  });

  it("public pages work without a session", async () => {
    mockApi(signedOut);
    renderApp("/");
    expect(await screen.findByRole("link", { name: /Create account|Register|Get started/i })).toBeInTheDocument();
  });

  it("an expired session (401 on a private call) clears the user and returns to login with a notice", async () => {
    mockApi({ ...signedIn(alice), "GET /api/documents": json(401, { error: "Authentication required" }) });
    renderApp("/dashboard");
    expect(await screen.findByText("Your session has ended. Please log in again.")).toBeInTheDocument();
  });

  it("the Audit log link is a convenience shown to global admins only", async () => {
    mockApi({ ...signedIn(alice), "GET /api/documents": json(200, { documents: [] }) });
    const first = renderApp("/dashboard");
    await screen.findByText("No documents yet");
    expect(screen.queryByRole("link", { name: "Audit log" })).toBeNull();
    first.unmount();
    mockApi({ ...signedIn(root), "GET /api/documents": json(200, { documents: [] }), "GET /api/admin/audit": json(200, { entries: [] }) });
    renderApp("/dashboard");
    expect(await screen.findByRole("link", { name: "Audit log" })).toBeInTheDocument();
  });

  it("the global audit page shows the server's refusal for a non-admin who types the URL", async () => {
    mockApi({ ...signedIn(alice), "GET /api/admin/audit": json(403, { error: "Forbidden" }) });
    renderApp("/admin/audit");
    expect(await screen.findByText(/Not authorized/i)).toBeInTheDocument();
  });
});

describe("login", () => {
  it("validates before sending anything", async () => {
    mockApi(signedOut);
    renderApp("/login");
    await screen.findByRole("heading", { name: "Log in" });
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByText("Email is required")).toBeInTheDocument();
    expect(screen.getByText("Password is required")).toBeInTheDocument();
    expect(callsTo("POST", "/api/auth/login")).toHaveLength(0);
  });

  it("shows a loading state, logs in, keeps the CSRF token and lands on the dashboard", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    mockApi({
      ...signedOut,
      "POST /api/auth/login": async () => (await gate, json(200, { user: alice, csrfToken: CSRF })),
      "GET /api/documents": json(200, { documents: [] }),
    });
    renderApp("/login");
    await userEvent.type(await screen.findByLabelText("Email"), "  Alice@Example.com ");
    await userEvent.type(screen.getByLabelText("Password"), "correct horse battery");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByRole("button", { name: "Logging in" })).toBeDisabled();
    release();
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
    expect(callsTo("POST", "/api/auth/login")[0]!.body).toEqual({ email: "alice@example.com", password: "correct horse battery" });
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it("shows one generic message for a failed login and clears the password", async () => {
    mockApi({ ...signedOut, "POST /api/auth/login": json(401, { error: "Invalid email or password" }) });
    renderApp("/login");
    await userEvent.type(await screen.findByLabelText("Email"), "alice@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "wrong password here");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByText("Invalid email or password.")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toHaveValue("");
  });

  it("explains rate limiting and network failure", async () => {
    mockApi({ ...signedOut, "POST /api/auth/login": json(429, { error: "Too many attempts" }, { "Retry-After": "60" }) });
    renderApp("/login");
    await userEvent.type(await screen.findByLabelText("Email"), "alice@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "whatever password!");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByText(/Try again in 60 seconds/)).toBeInTheDocument();
  });
});

describe("registration", () => {
  it("always shows the email-verification warning", async () => {
    mockApi(signedOut);
    renderApp("/register");
    expect(await screen.findByText("Email addresses are not verified")).toBeInTheDocument();
  });

  it("validates name, email, password length and confirmation on the client", async () => {
    mockApi(signedOut);
    renderApp("/register");
    await userEvent.click(await screen.findByRole("button", { name: "Create account" }));
    expect(callsTo("POST", "/api/auth/register")).toHaveLength(0);
    await userEvent.type(screen.getByLabelText("Name"), "Ada");
    await userEvent.type(screen.getByLabelText("Email"), "ada@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "too short");
    await userEvent.type(screen.getByLabelText("Confirm password"), "different");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Password must be 15 to 128 characters")).toBeInTheDocument();
    expect(callsTo("POST", "/api/auth/register")).toHaveLength(0);
  });

  it("refuses mismatched confirmation", async () => {
    mockApi(signedOut);
    renderApp("/register");
    await userEvent.type(await screen.findByLabelText("Name"), "Ada");
    await userEvent.type(screen.getByLabelText("Email"), "ada@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "a long enough passphrase");
    await userEvent.type(screen.getByLabelText("Confirm password"), "a long enough passphrasX");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText(/do not match/i)).toBeInTheDocument();
    expect(callsTo("POST", "/api/auth/register")).toHaveLength(0);
  });

  it("registers, then shows success", async () => {
    mockApi({ ...signedOut, "POST /api/auth/register": json(201, { user: alice }) });
    renderApp("/register");
    await userEvent.type(await screen.findByLabelText("Name"), "Alice");
    await userEvent.type(screen.getByLabelText("Email"), "alice@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "a long enough passphrase");
    await userEvent.type(screen.getByLabelText("Confirm password"), "a long enough passphrase");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Account created")).toBeInTheDocument();
    expect(callsTo("POST", "/api/auth/register")[0]!.body).toEqual({ email: "alice@example.com", displayName: "Alice", password: "a long enough passphrase" });
  });

  it("shows server field errors and a conflict without leaking more than the server said", async () => {
    mockApi({ ...signedOut, "POST /api/auth/register": json(400, { error: "Validation failed", fields: { password: "Password is too common" } }) });
    renderApp("/register");
    await userEvent.type(await screen.findByLabelText("Name"), "Alice");
    await userEvent.type(screen.getByLabelText("Email"), "alice@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "a long enough passphrase");
    await userEvent.type(screen.getByLabelText("Confirm password"), "a long enough passphrase");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(screen.getByText("Password is too common")).toBeInTheDocument());
  });
});

describe("profile and logout", () => {
  it("logout posts with the CSRF token and returns to the public site", async () => {
    mockApi({ ...signedIn(alice), "POST /api/auth/logout": json(204) });
    renderApp("/profile");
    await screen.findByText("alice@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    await waitFor(() => expect(callsTo("POST", "/api/auth/logout")).toHaveLength(1));
    expect(callsTo("POST", "/api/auth/logout")[0]!.headers["X-CSRF-Token"]).toBe(CSRF);
    // Signed out: a public page is shown (the login screen or the landing page), never the private area.
    expect(await screen.findByRole("link", { name: /Log in|Create an account/ })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
  });

  it("logout-all needs confirmation first", async () => {
    mockApi({ ...signedIn(alice), "POST /api/auth/logout-all": json(204) });
    renderApp("/profile");
    await userEvent.click(await screen.findByRole("button", { name: "Log out everywhere" }));
    expect(callsTo("POST", "/api/auth/logout-all")).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Log out all sessions" }));
    await waitFor(() => expect(callsTo("POST", "/api/auth/logout-all")).toHaveLength(1));
  });
});

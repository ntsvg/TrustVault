import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { objectUrls } from "./setup";
import { CSRF, DOC_ID, adminEntry, alice, asDelegatedAdmin, asViewer, bob, callsTo, doc, json, mockApi, perm, png, renderApp, root, signedIn } from "./helpers";

const details = (document: ReturnType<typeof doc>, extra: object = {}) => json(200, { document, ...extra });
const DOC = `/api/documents/${DOC_ID}`;

describe("dashboard states", () => {
  it("loading, then empty", async () => {
    mockApi({ ...signedIn(alice), "GET /api/documents": json(200, { documents: [] }) });
    renderApp("/dashboard");
    expect(await screen.findByText(/Loading your documents/)).toBeInTheDocument();
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
  });

  it("error with retry", async () => {
    let n = 0;
    mockApi({ ...signedIn(alice), "GET /api/documents": () => (++n === 1 ? json(500, { error: "Internal server error" }) : json(200, { documents: [] })) });
    renderApp("/dashboard");
    expect(await screen.findByText(/server had a problem/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
  });

  it("lists owned, shared and administered documents with distinct indicators and filters", async () => {
    mockApi({
      ...signedIn(alice),
      "GET /api/documents": json(200, {
        documents: [doc({ id: "1", name: "mine.pdf" }), { ...asViewer("VIEW"), id: "2", name: "viewonly.pdf" }, { ...asViewer("DOWNLOAD"), id: "3", name: "dl.pdf" }, { ...asDelegatedAdmin(), id: "4", name: "managed.pdf" }],
      }),
    });
    renderApp("/dashboard");
    await screen.findByText("mine.pdf");
    const row = (name: string) => screen.getByText(name).closest("li, tr, article, a, div")!.parentElement!;
    expect(row("mine.pdf")).toHaveTextContent(/owner/i);
    expect(row("viewonly.pdf")).toHaveTextContent(/view/i);
    expect(row("dl.pdf")).toHaveTextContent(/download/i);
    expect(row("managed.pdf")).toHaveTextContent(/admin/i);
    await userEvent.click(within(screen.getByRole("group", { name: "Filter documents" })).getByRole("button", { name: /Shared/ }));
    expect(screen.queryByText("mine.pdf")).toBeNull();
    expect(screen.getByText("viewonly.pdf")).toBeInTheDocument();
  });
});

describe("VIEW versus DOWNLOAD in the UI (the server stays the authority)", () => {
  it("VIEW-only: View is offered, Download is not, and there is an explanation", async () => {
    mockApi({ ...signedIn(alice), [`GET ${DOC}`]: details(asViewer("VIEW")) });
    renderApp(`/documents/${DOC_ID}`);
    expect(await screen.findByRole("link", { name: /View/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Download/ })).toBeNull();
    expect(screen.getByText(/view-only access/i)).toBeInTheDocument();
    expect(screen.queryByText("Sharing")).toBeNull();
    expect(screen.queryByText("Audit history")).toBeNull();
  });

  it("DOWNLOAD: the download request is authenticated, no-store, and saved via a temporary in-memory URL that is revoked", async () => {
    mockApi({
      ...signedIn(alice),
      [`GET ${DOC}`]: details(asViewer("DOWNLOAD")),
      [`GET ${DOC}/download`]: { status: 200, blob: new Blob(["%PDF"], { type: "application/pdf" }) },
    });
    renderApp(`/documents/${DOC_ID}`);
    await userEvent.click(await screen.findByRole("button", { name: /Download original/ }));
    await waitFor(() => expect(objectUrls.revoked.length).toBe(1));
    expect(objectUrls.created[0]).toMatch(/^blob:/);
    const call = callsTo("GET", `${DOC}/download`)[0]!;
    expect(call).toMatchObject({ credentials: "include", cache: "no-store" });
  });

  it("a refused download (access revoked meanwhile) shows an error and keeps nothing", async () => {
    mockApi({
      ...signedIn(alice),
      [`GET ${DOC}`]: (() => { let n = 0; return () => (++n === 1 ? details(asViewer("DOWNLOAD")) : json(404, { error: "Not found" })); })(),
      [`GET ${DOC}/download`]: json(403, { error: "Forbidden" }),
    });
    renderApp(`/documents/${DOC_ID}`);
    await userEvent.click(await screen.findByRole("button", { name: /Download original/ }));
    expect(await screen.findByText("Document not available")).toBeInTheDocument(); // the page reloaded its permissions
    expect(objectUrls.created).toHaveLength(0);
  });

  it("delegated admin: manages but is offered neither View nor Download", async () => {
    mockApi({ ...signedIn(root), [`GET ${DOC}`]: details(asDelegatedAdmin(), { permissions: [], admins: [adminEntry()] }), [`GET ${DOC}/audit`]: json(200, { entries: [] }) });
    renderApp(`/documents/${DOC_ID}`);
    expect(await screen.findByText(/You manage this document as a delegated admin/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^View/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Download/ })).toBeNull();
    expect(screen.getByText("Sharing")).toBeInTheDocument();
  });
});

describe("owner versus delegated admin controls (G4)", () => {
  const managed = (userIsOwner: boolean) =>
    details(userIsOwner ? doc() : asDelegatedAdmin(), { permissions: [perm()], admins: [adminEntry()] });

  it("owner can appoint and remove admins", async () => {
    mockApi({ ...signedIn(alice), [`GET ${DOC}`]: managed(true), [`GET ${DOC}/audit`]: json(200, { entries: [] }) });
    renderApp(`/documents/${DOC_ID}`);
    expect(await screen.findByRole("button", { name: "Appoint" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove admin root@example.com" })).toBeInTheDocument();
  });

  it("a delegated admin can share and revoke but sees no appoint/remove controls", async () => {
    mockApi({ ...signedIn(root), [`GET ${DOC}`]: managed(false), [`GET ${DOC}/audit`]: json(200, { entries: [] }) });
    renderApp(`/documents/${DOC_ID}`);
    expect(await screen.findByRole("button", { name: "Share" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revoke access for bob@example.com" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Appoint" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove admin/ })).toBeNull();
    expect(screen.getByText(/Only the owner can appoint or remove/)).toBeInTheDocument();
    // The backend lets a delegated admin delete (manage); the owner-only action is appointing admins.
    expect(screen.getByRole("button", { name: /^Delete/ })).toBeInTheDocument();
  });

  it("owner appoints an admin with the CSRF header and the list refreshes", async () => {
    let admins = [] as ReturnType<typeof adminEntry>[];
    mockApi({
      ...signedIn(alice),
      [`GET ${DOC}`]: () => details(doc(), { permissions: [], admins }),
      [`GET ${DOC}/audit`]: json(200, { entries: [] }),
      [`PUT ${DOC}/admins`]: () => ((admins = [adminEntry()]), json(200, { changed: true })),
    });
    renderApp(`/documents/${DOC_ID}`);
    await userEvent.type(await screen.findByLabelText("Admin's email"), "root@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Appoint" }));
    expect(await screen.findByRole("button", { name: "Remove admin root@example.com" })).toBeInTheDocument();
    const put = callsTo("PUT", `${DOC}/admins`)[0]!;
    expect(put.body).toEqual({ email: "root@example.com" });
    expect(put.headers["X-CSRF-Token"]).toBe(CSRF);
  });

  it("when the server refuses an appointment, the UI shows the refusal and changes nothing", async () => {
    mockApi({ ...signedIn(alice), [`GET ${DOC}`]: details(doc(), { permissions: [], admins: [] }), [`GET ${DOC}/audit`]: json(200, { entries: [] }), [`PUT ${DOC}/admins`]: json(422, { error: "That account is not an admin" }) });
    renderApp(`/documents/${DOC_ID}`);
    await userEvent.type(await screen.findByLabelText("Admin's email"), "bob@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Appoint" }));
    expect(await screen.findByText("That account is not an admin")).toBeInTheDocument();
  });

  it("management panels never render from the role alone: no lists from the server, no panels", async () => {
    mockApi({ ...signedIn(root), [`GET ${DOC}`]: details(doc({ ownerId: alice.id, access: { relationship: "owner", level: null, canView: true, canDownload: true, canManage: true } })) });
    renderApp(`/documents/${DOC_ID}`);
    await screen.findByText("contract.pdf");
    expect(screen.queryByText("Sharing")).toBeNull();
    expect(screen.queryByText("Delegated admins")).toBeNull();
  });
});

describe("sharing", () => {
  const setup = (extra: Record<string, never> = {}) =>
    mockApi({
      ...signedIn(alice),
      [`GET ${DOC}`]: details(doc(), { permissions: [perm()], admins: [] }),
      [`GET ${DOC}/audit`]: json(200, { entries: [] }),
      ...extra,
    });

  it("shows the verification warning and requires the identity confirmation before sharing", async () => {
    setup();
    renderApp(`/documents/${DOC_ID}`);
    expect(await screen.findAllByText("Email addresses are not verified")).not.toHaveLength(0);
    await userEvent.type(screen.getByLabelText("Recipient email"), "carol@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(callsTo("PUT", `${DOC}/permissions`)).toHaveLength(0);
    expect(await screen.findByText(/confirm/i, { selector: "[role=alert], .text-red-700, p, span" })).toBeInTheDocument();
  });

  it("shares with the chosen level once confirmed", async () => {
    mockApi({
      ...signedIn(alice),
      [`GET ${DOC}`]: details(doc(), { permissions: [], admins: [] }),
      [`GET ${DOC}/audit`]: json(200, { entries: [] }),
      [`PUT ${DOC}/permissions`]: json(200, { changed: true, level: "DOWNLOAD" }),
    });
    renderApp(`/documents/${DOC_ID}`);
    await userEvent.type(await screen.findByLabelText("Recipient email"), "Carol@Example.com");
    await userEvent.selectOptions(screen.getByLabelText("Access level"), "DOWNLOAD");
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "Share" }));
    await waitFor(() => expect(callsTo("PUT", `${DOC}/permissions`)).toHaveLength(1));
    expect(callsTo("PUT", `${DOC}/permissions`)[0]!.body).toEqual({ email: "carol@example.com", level: "DOWNLOAD" });
  });

  it("revoking asks first, and Cancel sends nothing", async () => {
    mockApi({
      ...signedIn(alice),
      [`GET ${DOC}`]: details(doc(), { permissions: [perm()], admins: [] }),
      [`GET ${DOC}/audit`]: json(200, { entries: [] }),
      [`DELETE ${DOC}/permissions/${bob.id}`]: json(200, { changed: true }),
    });
    renderApp(`/documents/${DOC_ID}`);
    await userEvent.click(await screen.findByRole("button", { name: "Revoke access for bob@example.com" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(callsTo("DELETE", `${DOC}/permissions/${bob.id}`)).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Revoke access for bob@example.com" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Revoke access" }));
    await waitFor(() => expect(callsTo("DELETE", `${DOC}/permissions/${bob.id}`)).toHaveLength(1));
    expect(callsTo("DELETE", `${DOC}/permissions/${bob.id}`)[0]!.headers["X-CSRF-Token"]).toBe(CSRF);
  });
});

describe("delete and not-available handling", () => {
  it("delete needs explicit confirmation", async () => {
    mockApi({ ...signedIn(alice), [`GET ${DOC}`]: details(doc(), { permissions: [], admins: [] }), [`GET ${DOC}/audit`]: json(200, { entries: [] }), [`DELETE ${DOC}`]: json(200, { deleted: true, purged: true }), "GET /api/documents": json(200, { documents: [] }) });
    renderApp(`/documents/${DOC_ID}`);
    await userEvent.click(await screen.findByRole("button", { name: /^Delete/ }));
    expect(callsTo("DELETE", DOC)).toHaveLength(0);
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete permanently" }));
    await waitFor(() => expect(callsTo("DELETE", DOC)).toHaveLength(1));
  });

  it.each([403, 404])("a %i on the document page shows the same neutral screen and no content", async (status) => {
    mockApi({ ...signedIn(alice), [`GET ${DOC}`]: json(status, { error: "x" }) });
    renderApp(`/documents/${DOC_ID}`);
    expect(await screen.findByText("Document not available")).toBeInTheDocument();
    expect(screen.queryByText("contract.pdf")).toBeNull();
  });
});

describe("audit history (G5: display only)", () => {
  it("renders the server's entries and offers no way to edit them", async () => {
    mockApi({
      ...signedIn(alice),
      [`GET ${DOC}`]: details(doc(), { permissions: [], admins: [] }),
      [`GET ${DOC}/audit`]: json(200, { entries: [
        { seq: "7", occurredAt: "2026-12-10T05:00:00.000Z", actorId: alice.id, targetUserId: null, action: "document.upload", outcome: "SUCCESS" },
        { seq: "8", occurredAt: "2026-12-10T05:05:00.000Z", actorId: bob.id, targetUserId: null, action: "content.view", outcome: "DENIED" },
      ] }),
    });
    renderApp(`/documents/${DOC_ID}`);
    const card = (await screen.findByText("Audit history")).closest("section, div")!.parentElement!;
    expect(await within(card).findByText("SUCCESS")).toBeInTheDocument();
    expect(within(card).getByText("DENIED")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /edit|delete|remove/i })).toBeNull();
  });
});

describe("secure viewer", () => {
  const VIEW = { id: "v1", pageCount: 3, expiresAt: "2099-01-01T00:00:00.000Z", pageUrl: "ignored" };
  const PAGE = (p: number, v = "v1") => `${DOC}/views/${v}/pages/${p}`;

  it("starts a view session, then shows the server-rendered page through an in-memory blob (never the download route)", async () => {
    mockApi({
      ...signedIn(alice),
      [`POST ${DOC}/views`]: json(201, { view: VIEW }),
      [`GET ${DOC}`]: details(asViewer("VIEW")),
      [`GET ${PAGE(1)}`]: png(),
      [`GET ${PAGE(2)}`]: png(),
    });
    renderApp(`/documents/${DOC_ID}/view`);
    const img = await screen.findByRole("img", { name: /Page 1 of 3/ });
    expect(img).toHaveAttribute("src", expect.stringMatching(/^blob:/));
    expect(callsTo("POST", `${DOC}/views`)).toHaveLength(1);
    expect(callsTo("POST", `${DOC}/views`)[0]!.headers["X-CSRF-Token"]).toBe(CSRF);
    expect(callsTo("GET", PAGE(1))[0]).toMatchObject({ credentials: "include", cache: "no-store" });
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("img", { name: /Page 2 of 3/ })).toBeInTheDocument();
    expect(objectUrls.revoked.length).toBeGreaterThan(0); // the previous page was released
    expect(callsTo("GET", `${DOC}/download`)).toHaveLength(0);
  });

  it("revoked while viewing: the next page request fails, a fresh view session is refused, and the page is cleared (G2)", async () => {
    let revoked = false;
    mockApi({
      ...signedIn(alice),
      [`POST ${DOC}/views`]: () => (revoked ? json(404, { error: "Not found" }) : json(201, { view: VIEW })),
      [`GET ${DOC}`]: details(asViewer("VIEW")),
      [`GET ${PAGE(1)}`]: png(),
      [`GET ${PAGE(2)}`]: () => json(404, { error: "Not found" }),
    });
    renderApp(`/documents/${DOC_ID}/view`);
    await screen.findByRole("img", { name: /Page 1/ });
    revoked = true;
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Access ended")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
    expect(objectUrls.revoked.length).toBe(objectUrls.created.length); // nothing left in memory
  });

  it("an expired view session (page 404 but access still valid) is renewed transparently", async () => {
    let started = 0;
    mockApi({
      ...signedIn(alice),
      [`POST ${DOC}/views`]: () => json(201, { view: { ...VIEW, id: `v${++started}` } }),
      [`GET ${DOC}`]: details(asViewer("VIEW")),
      [`GET ${PAGE(1, "v1")}`]: json(404, { error: "Not found" }),
      [`GET ${PAGE(1, "v2")}`]: png(),
    });
    renderApp(`/documents/${DOC_ID}/view`);
    expect(await screen.findByRole("img", { name: /Page 1/ })).toBeInTheDocument();
    expect(started).toBe(2);
  });

  it("no access at all: the viewer shows 'Access ended' and never requests a page", async () => {
    mockApi({ ...signedIn(alice), [`POST ${DOC}/views`]: json(404, { error: "Not found" }), [`GET ${DOC}`]: json(404, { error: "Not found" }) });
    renderApp(`/documents/${DOC_ID}/view`);
    expect(await screen.findByText("Access ended")).toBeInTheDocument();
    expect(callsTo("GET", /pages/)).toHaveLength(0);
  });

  it("a server error is shown as an error, not as revoked access", async () => {
    mockApi({ ...signedIn(alice), [`POST ${DOC}/views`]: json(500, { error: "Internal server error" }), [`GET ${DOC}`]: json(500, { error: "x" }) });
    renderApp(`/documents/${DOC_ID}/view`);
    expect(await screen.findByText(/server had a problem/i)).toBeInTheDocument();
    expect(screen.queryByText("Access ended")).toBeNull();
  });
});

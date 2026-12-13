import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { alice, json, mockApi, renderApp, signedIn, callsTo } from "./helpers";

describe("upload page", () => {
  it("rejects a wrong file type and an oversized file in the browser (UX only) without sending anything", async () => {
    mockApi(signedIn(alice));
    renderApp("/upload");
    const input = (await screen.findByLabelText(/file/i, { selector: "input" })) as HTMLInputElement;
    await userEvent.upload(input, new File(["x"], "a.html", { type: "text/html" }), { applyAccept: false });
    expect(await screen.findByText(/PDF, PNG and JPEG/)).toBeInTheDocument();
    const big = new File(["x"], "big.pdf", { type: "application/pdf" });
    Object.defineProperty(big, "size", { value: 11 * 1024 * 1024 });
    await userEvent.upload(input, big, { applyAccept: false });
    expect((await screen.findAllByText(/10 MB/)).length).toBeGreaterThan(0);
    expect(callsTo("POST", "/api/documents")).toHaveLength(0);
  });

  it("shows the server's message when the server rejects the file (the server is the real check)", async () => {
    // XHR is used for progress, so the network boundary here is XMLHttpRequest.
    class FakeXhr {
      status = 422; responseText = JSON.stringify({ error: "PDF has more than 50 pages" });
      upload = { onprogress: null as null | ((e: ProgressEvent) => void) };
      onload: null | (() => void) = null; onerror: null | (() => void) = null; onabort: null | (() => void) = null;
      withCredentials = false; headers: Record<string, string> = {};
      open() {} setRequestHeader(k: string, v: string) { this.headers[k] = v; }
      getResponseHeader() { return null; }
      abort() {}
      send() { this.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 10 } as ProgressEvent); queueMicrotask(() => this.onload?.()); }
    }
    (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = FakeXhr;
    mockApi(signedIn(alice));
    renderApp("/upload");
    const input = (await screen.findByLabelText(/file/i, { selector: "input" })) as HTMLInputElement;
    await userEvent.upload(input, new File(["%PDF"], "ok.pdf", { type: "application/pdf" }));
    const submit = screen.queryByRole("button", { name: /^Upload/ });
    if (submit) await userEvent.click(submit);
    await waitFor(() => expect(screen.getByText(/more than 50 pages/)).toBeInTheDocument());
  });
});

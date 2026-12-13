import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { setCsrfToken, setUnauthorizedHandler } from "../src/api/client";

// jsdom has no object-URL support. The viewer and download use blob: URLs, so they are stubbed and observed.
export const objectUrls = { created: [] as string[], revoked: [] as string[] };
URL.createObjectURL = vi.fn(() => {
  const url = `blob:test/${objectUrls.created.length}`;
  objectUrls.created.push(url);
  return url;
});
URL.revokeObjectURL = vi.fn((url: string) => void objectUrls.revoked.push(url));

afterEach(() => {
  cleanup();
  setCsrfToken(null);
  setUnauthorizedHandler(null);
  objectUrls.created.length = 0;
  objectUrls.revoked.length = 0;
  vi.restoreAllMocks();
  vi.stubGlobal("fetch", undefined);
});

import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { assertRuntimeRole } from "../src/db/assertRuntimeRole.js";
import { createPrisma } from "../src/db/prisma.js";
import { appUrl, ownerUrl, testEnv } from "./helpers.js";

const db = createPrisma(appUrl);
const app = createApp({ env: testEnv(), db });
afterAll(() => db.$disconnect());

describe("application skeleton", () => {
  it("reports health through the restricted database role", async () => {
    const response = await request(app).get("/api/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
  });

  it("sends security headers and does not advertise Express", async () => {
    const { headers } = await request(app).get("/api/health");
    expect(headers["cache-control"]).toBe("no-store");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["x-powered-by"]).toBeUndefined();
  });

  it("returns generic JSON for unknown routes and bad bodies", async () => {
    expect((await request(app).get("/api/nope")).body).toEqual({ error: "Not found" });

    const bad = await request(app)
      .post("/api/nope")
      .set("Origin", testEnv().APP_ORIGIN) // state-changing requests must now name our origin
      .set("Content-Type", "application/json")
      .send("{oops");
    expect(bad.status).toBe(400);
    expect(bad.body).toEqual({ error: "Bad request" });
  });

  it("accepts the runtime role at startup and rejects the owner role", async () => {
    await expect(assertRuntimeRole(db)).resolves.toBeUndefined();

    const owner = createPrisma(ownerUrl);
    await expect(assertRuntimeRole(owner)).rejects.toThrow(/restricted/);
    await owner.$disconnect();
  });
});

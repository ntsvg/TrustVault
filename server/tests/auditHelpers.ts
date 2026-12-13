import { randomUUID } from "node:crypto";
import { loginRequest, post, PASSWORD, TEST_DOMAIN } from "./authHelpers.js";

export { loginRequest, post };
export const registerBody = () => ({ email: `${randomUUID()}@${TEST_DOMAIN}`, displayName: "Audit Test", password: PASSWORD });

import assert from "node:assert/strict";
import { generateJWT, verifyJWT } from "../dist/server.js";
const secret = "test-secret-long-enough-for-signing";
const token = generateJWT({ userId: "1", email: "test@example.com" }, secret);
assert.equal(verifyJWT(token, secret).payload?.userId, "1");
assert.equal(verifyJWT(token, "wrong-secret").isValid, false);

import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "@misc/env";

// Compares digests rather than raw values so the check runs in constant time for any input length.
export const authorized = (request: Request) => {
  const presented = createHash("sha256").update(request.headers.get("authorization") ?? "").digest();
  const expected = createHash("sha256").update(`Bearer ${env.ADMIN_TOKEN}`).digest();
  return timingSafeEqual(presented, expected);
};

// Thrown by the /api guard and mapped to a 401 response in src/index.ts.
export class UnauthorizedError extends Error {}

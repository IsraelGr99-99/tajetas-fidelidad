import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { generateScanToken, parseScanPayload } = await import("./scan-token");

describe("token QR", () => {
  test("el payload no contiene más que prefijo y token aleatorio", () => {
    const { payload, hash } = generateScanToken();
    expect(payload).toMatch(/^CN1\.[A-Za-z0-9_-]{43}$/);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(parseScanPayload(payload)?.hash).toBe(hash);
  });
  test("dos tokens nunca se repiten", () => {
    expect(generateScanToken().payload).not.toBe(generateScanToken().payload);
  });
  test.each(["", "CN1.", "CN1.corto", "https://ejemplo.com", "CN2." + "a".repeat(43), "CN1." + "a".repeat(42) + "*"])(
    "rechaza entrada no confiable %j",
    (raw) => expect(parseScanPayload(raw)).toBeNull(),
  );
});

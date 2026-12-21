import test from "node:test";
import assert from "node:assert/strict";

import {
  encryptLoginPassword,
  getPublicKeyParameters,
  RSA_MAX_PASSWORD_BYTES,
} from "../src/rsa.mjs";

test("RSA encryption matches the existing Python backend vector", () => {
  const encrypted = encryptLoginPassword("Test@123", {
    randomBytes: (length) => new Uint8Array(length).fill(1),
  });
  assert.equal(
    encrypted,
    "kImPyyS/L3fx90JDml0ZKvbu6iHiFMPEm2zqETy6Z44rfVILoshna2UAXDd+1vHMAi92OKz61+f8Su82GdMX/3xOH8VI8aCmX8SA4gjUlg1kUheW91X6x1AhowIPQheM932OQNFFRRadZoCGPrRymwXNVfG7ZCuMPZY80Y98V9I=",
  );
});

test("RSA encryption uses random padding and rejects oversized passwords", () => {
  const first = encryptLoginPassword("Example@123");
  const second = encryptLoginPassword("Example@123");
  assert.notEqual(first, second);
  assert.equal(Buffer.from(first, "base64").length, 128);
  assert.equal(Buffer.from(second, "base64").length, 128);
  assert.equal(RSA_MAX_PASSWORD_BYTES, 117);
  assert.throws(
    () => encryptLoginPassword("a".repeat(RSA_MAX_PASSWORD_BYTES + 1)),
    (error) => error.code === "PASSWORD_TOO_LONG",
  );
  assert.equal(getPublicKeyParameters().keySize, 128);
});

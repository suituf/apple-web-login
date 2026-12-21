const RSA_PUBLIC_KEY_DER_BASE64 =
  "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC0Jr1NzVUQMburkZT6Rkt0eaPm" +
  "H8TN6E258l2tZMJgVCP/sL4oKjroKYmNPBkSSiLKFr9wwJqfesMeef6ChGRUXjG6" +
  "DX0oxQRe0f5/UnyEm/NicJwz9xwkU34gbuo1VB/EA2QZ5dl1rj9iSsiqKLK6/QFl" +
  "VuzslRdAXYZC79vprwIDAQAB";

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const textEncoder = new TextEncoder();
let cachedParameters = null;

function decodeBase64(value) {
  const bytes = [];
  let accumulator = 0;
  let bits = 0;
  for (const character of value) {
    if (character === "=") break;
    const index = BASE64_ALPHABET.indexOf(character);
    if (index < 0) {
      if (/\s/.test(character)) continue;
      throw new Error("RSA 公钥格式不正确");
    }
    accumulator = (accumulator << 6) | index;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((accumulator >> bits) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

function encodeBase64(bytes) {
  let output = "";
  for (let offset = 0; offset < bytes.length; offset += 3) {
    const first = bytes[offset];
    const second = offset + 1 < bytes.length ? bytes[offset + 1] : 0;
    const third = offset + 2 < bytes.length ? bytes[offset + 2] : 0;
    const combined = (first << 16) | (second << 8) | third;
    output += BASE64_ALPHABET[(combined >> 18) & 63];
    output += BASE64_ALPHABET[(combined >> 12) & 63];
    output += offset + 1 < bytes.length
      ? BASE64_ALPHABET[(combined >> 6) & 63]
      : "=";
    output += offset + 2 < bytes.length
      ? BASE64_ALPHABET[combined & 63]
      : "=";
  }
  return output;
}

function readDerLength(bytes, offset) {
  if (offset >= bytes.length) throw new Error("RSA 公钥长度无效");
  const first = bytes[offset];
  if (first < 0x80) return { length: first, next: offset + 1 };
  const count = first & 0x7f;
  if (count === 0 || count > 4 || offset + 1 + count > bytes.length) {
    throw new Error("RSA 公钥编码无效");
  }
  let length = 0;
  for (let index = 0; index < count; index += 1) {
    length = (length << 8) | bytes[offset + 1 + index];
  }
  return { length, next: offset + 1 + count };
}

function readDerValue(bytes, offset, expectedTag) {
  if (offset >= bytes.length || bytes[offset] !== expectedTag) {
    throw new Error("RSA 公钥结构无效");
  }
  const { length, next } = readDerLength(bytes, offset + 1);
  const end = next + length;
  if (end > bytes.length) throw new Error("RSA 公钥长度无效");
  return { value: bytes.subarray(next, end), next: end };
}

function bytesToBigInt(bytes) {
  let result = 0n;
  for (const value of bytes) result = (result << 8n) | BigInt(value);
  return result;
}

function bigIntToBytes(value, length) {
  const output = new Uint8Array(length);
  let remaining = value;
  for (let index = length - 1; index >= 0; index -= 1) {
    output[index] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return output;
}

function modularPower(base, exponent, modulus) {
  let result = 1n;
  let factor = base % modulus;
  let power = exponent;
  while (power > 0n) {
    if (power & 1n) result = (result * factor) % modulus;
    factor = (factor * factor) % modulus;
    power >>= 1n;
  }
  return result;
}

export function getPublicKeyParameters() {
  if (cachedParameters) return cachedParameters;
  const der = decodeBase64(RSA_PUBLIC_KEY_DER_BASE64);
  const outerSequence = readDerValue(der, 0, 0x30).value;
  const algorithm = readDerValue(outerSequence, 0, 0x30);
  const bitString = readDerValue(outerSequence, algorithm.next, 0x03).value;
  if (bitString.length === 0 || bitString[0] !== 0) {
    throw new Error("RSA 公钥 BIT STRING 无效");
  }
  const rsaSequence = readDerValue(bitString.subarray(1), 0, 0x30).value;
  const modulusValue = readDerValue(rsaSequence, 0, 0x02);
  const exponentValue = readDerValue(rsaSequence, modulusValue.next, 0x02);
  const modulus = bytesToBigInt(modulusValue.value);
  const exponent = bytesToBigInt(exponentValue.value);
  const keySize = Math.ceil(modulus.toString(2).length / 8);
  cachedParameters = { modulus, exponent, keySize };
  return cachedParameters;
}

function defaultRandomBytes(length) {
  const output = new Uint8Array(length);
  if (!globalThis.crypto?.getRandomValues) {
    throw new Error("当前运行环境不支持安全随机数");
  }
  let offset = 0;
  while (offset < length) {
    const temporary = new Uint8Array(length - offset);
    globalThis.crypto.getRandomValues(temporary);
    for (const value of temporary) {
      if (value === 0) continue;
      output[offset] = value;
      offset += 1;
      if (offset === length) break;
    }
  }
  return output;
}

export function encryptLoginPassword(password, options = {}) {
  const message = textEncoder.encode(String(password ?? ""));
  const { modulus, exponent, keySize } = getPublicKeyParameters();
  const paddingLength = keySize - message.length - 3;
  if (paddingLength < 8) {
    const error = new Error("登录密码过长");
    error.code = "PASSWORD_TOO_LONG";
    throw error;
  }

  const randomProvider = options.randomBytes || defaultRandomBytes;
  const random = randomProvider(paddingLength);
  if (!(random instanceof Uint8Array) || random.length !== paddingLength) {
    throw new Error("随机填充长度不正确");
  }
  const padding = Uint8Array.from(random, (value) => value || 1);
  const block = new Uint8Array(keySize);
  block[0] = 0x00;
  block[1] = 0x02;
  block.set(padding, 2);
  block[2 + paddingLength] = 0x00;
  block.set(message, 3 + paddingLength);

  const encrypted = modularPower(
    bytesToBigInt(block),
    exponent,
    modulus,
  );
  return encodeBase64(bigIntToBytes(encrypted, keySize));
}

export const RSA_MAX_PASSWORD_BYTES =
  getPublicKeyParameters().keySize - 11;

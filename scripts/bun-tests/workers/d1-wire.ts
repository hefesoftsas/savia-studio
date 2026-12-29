// JSON representation for D1's binary values across the local test transport.
export function encodeD1(value: any): any {
  if (value === undefined) return { $saviaD1Scalar: "undefined" };
  if (typeof value === "bigint")
    return { $saviaD1Scalar: "bigint", value: String(value) };
  if (typeof value === "number" && !Number.isFinite(value))
    return { $saviaD1Scalar: "number", value: String(value) };
  if (value instanceof Date)
    return { $saviaD1Scalar: "date", value: value.toISOString() };
  if (value instanceof ArrayBuffer)
    return { $saviaD1Bytes: Array.from(new Uint8Array(value)) };
  if (ArrayBuffer.isView(value))
    return {
      $saviaD1Bytes: Array.from(
        new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
      ),
    };
  if (Array.isArray(value)) return value.map(encodeD1);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, encodeD1(item)]),
    );
  return value;
}
export function decodeD1(value: any): any {
  if (value?.$saviaD1Scalar === "undefined") return undefined;
  if (value?.$saviaD1Scalar === "bigint") return BigInt(value.value);
  if (value?.$saviaD1Scalar === "number") return Number(value.value);
  if (value?.$saviaD1Scalar === "date") return new Date(value.value);
  if (value && typeof value === "object" && Array.isArray(value.$saviaD1Bytes))
    return new Uint8Array(value.$saviaD1Bytes).buffer;
  if (Array.isArray(value)) return value.map(decodeD1);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, decodeD1(item)]),
    );
  return value;
}

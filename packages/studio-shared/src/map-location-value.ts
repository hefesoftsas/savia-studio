export type MapLocationValue = {
  lat: number;
  lng: number;
  label?: string;
  address?: string;
};

export function parseMapLocation(value: unknown): MapLocationValue | null {
  // Every record cell can pass through this helper. Only an object or
  // JSON object can contain coordinates. Skip errors for ordinary text
  // and avoid constructing schema failures for numbers and booleans.
  let candidate: unknown = value;
  if (typeof value === "string") {
    if (!value.trimStart().startsWith("{")) return null;
    try {
      candidate = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate))
    return null;
  // This synchronous path also runs during local writes. Keep it in
  // parity with mapLocationValueSchema without loading picker schemas.
  const { lat, lng, label, address } = candidate as Record<string, unknown>;
  if (
    typeof lat !== "number" ||
    !(lat >= -90 && lat <= 90) ||
    typeof lng !== "number" ||
    !(lng >= -180 && lng <= 180) ||
    (label !== undefined &&
      (typeof label !== "string" || label.trim().length > 200)) ||
    (address !== undefined &&
      (typeof address !== "string" || address.trim().length > 500))
  )
    return null;
  const result: MapLocationValue = { lat, lng };
  if ("label" in candidate) result.label = label?.trim();
  if ("address" in candidate) result.address = address?.trim();
  return result;
}

export function formatMapLocationSummary(value: unknown) {
  const location = parseMapLocation(value);
  if (!location) return "";
  return (
    location.label ||
    location.address ||
    `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`
  );
}

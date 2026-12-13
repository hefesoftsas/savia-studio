export type RetryPolicy = "off" | "reads" | "idempotent";
export function retryDelay(response: Response, attempt: number) {
  const raw = response.headers.get("retry-after");
  if (!raw) return attempt * 300;
  const ms = /^\d+$/.test(raw)
    ? Number(raw) * 1000
    : Date.parse(raw) - Date.now();
  return Number.isFinite(ms) && ms <= 5000 ? Math.max(ms, attempt * 300) : null;
}
function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timeout);
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}
export async function providerFetch(
  request: Request,
  policy: RetryPolicy,
  onRetry: () => void,
  send: (r: Request) => Promise<Response> = (r) => fetch(r),
  sleep = wait,
) {
  const read = ["GET", "HEAD"].includes(request.method);
  if (
    policy === "off" ||
    (!read &&
      (policy !== "idempotent" || request.headers.has("idempotency-key")))
  )
    return send(request);
  if (!read) request.headers.set("Idempotency-Key", crypto.randomUUID());
  for (let attempt = 1; ; attempt++) {
    request.signal.throwIfAborted();
    let response: Response;
    try {
      response = await send(request.clone() as Request);
    } catch (error) {
      if (
        attempt >= 3 ||
        request.signal.aborted ||
        !(error instanceof TypeError)
      )
        throw error;
      await sleep(300 * attempt, request.signal);
      onRetry();
      continue;
    }
    if (attempt >= 3 || ![429, 502, 503, 504].includes(response.status))
      return response;
    const delay = retryDelay(response, attempt);
    if (delay === null) return response;
    void response.body?.cancel().catch(() => undefined);
    await sleep(delay, request.signal);
    onRetry();
  }
}

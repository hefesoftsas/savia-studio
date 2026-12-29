// Performs synchronous-test formatter requests in workerd on a separate thread.
declare const self: Worker;
self.onmessage = async (
  event: MessageEvent<{
    url: string;
    request: string;
    shared: SharedArrayBuffer;
  }>,
) => {
  const { url, request, shared } = event.data;
  const state = new Int32Array(shared, 0, 2);
  const bytes = new Uint8Array(shared, 8);
  try {
    const response = await fetch(new URL("/__savia_test/intl", url), {
      method: "POST",
      body: request,
    });
    if (!response.ok)
      throw new Error(`Workerd formatter returned ${response.status}`);
    const body = new Uint8Array(await response.arrayBuffer());
    if (body.length > bytes.length)
      throw new Error("Formatter response too large");
    bytes.set(body);
    Atomics.store(state, 1, body.length);
    Atomics.store(state, 0, 1);
  } catch (error) {
    const body = new TextEncoder().encode(String(error));
    bytes.set(body);
    Atomics.store(state, 1, body.length);
    Atomics.store(state, 0, -1);
  } finally {
    Atomics.notify(state, 0);
  }
};

// Bun and workerd can ship different IANA timezone databases. The calendar
// suite uses workerd's formatter so it verifies the deployed runtime's rules.
export function installWorkerdIntl(url: URL) {
  const worker = new Worker(new URL("./intl-worker.ts", import.meta.url), {
    type: "module",
  });
  const original = Intl.DateTimeFormat.prototype.formatToParts;
  const options = new WeakMap<
    Intl.DateTimeFormat,
    { locale: string; options: Intl.DateTimeFormatOptions }
  >();
  const DateTimeFormat = Intl.DateTimeFormat;
  const tracked = new Proxy(DateTimeFormat, {
    construct(
      target,
      args: [string | undefined, Intl.DateTimeFormatOptions | undefined],
      newTarget,
    ) {
      const formatter = Reflect.construct(
        target,
        args,
        newTarget,
      ) as Intl.DateTimeFormat;
      options.set(formatter, {
        locale: args[0] ?? "en-US",
        options: args[1] ?? {},
      });
      return formatter;
    },
  });
  Intl.DateTimeFormat = tracked;
  DateTimeFormat.prototype.formatToParts = function (instant?: number | Date) {
    const config = options.get(this);
    if (!config?.options.timeZone) return original.call(this, instant);
    const shared = new SharedArrayBuffer(65536);
    const state = new Int32Array(shared, 0, 2);
    worker.postMessage({
      url: url.href,
      shared,
      request: JSON.stringify({
        ...config,
        instant: Number(instant ?? Date.now()),
      }),
    });
    if (Atomics.wait(state, 0, 0, 10000) === "timed-out")
      throw new Error("Workerd formatter timed out");
    const body = new TextDecoder().decode(
      new Uint8Array(shared, 8, Atomics.load(state, 1)),
    );
    if (Atomics.load(state, 0) < 0) throw new Error(body);
    return JSON.parse(body);
  };
  return () => {
    Intl.DateTimeFormat = DateTimeFormat;
    DateTimeFormat.prototype.formatToParts = original;
    worker.terminate();
  };
}

import { expect, it, vi } from "vitest";
import { shellBootstrapJs } from "../src/plugin-store";
it.each([true, false])(
  "exposes only visible ordered plugin steps (offline %s)",
  (offline) => {
    const script = shellBootstrapJs(offline);
    const part = script.slice(
      script.indexOf("function tourVisible"),
      script.indexOf("let lastHeight"),
    );
    const entry = (order: number) => ({
      dataset: {
        saviaTourTitle: "Task " + order,
        saviaTour: "Details",
        saviaTourOrder: order,
      },
      getClientRects: () => (order ? [1] : []),
      closest: () => null,
      scrollIntoView: vi.fn(),
      getBoundingClientRect: () => ({ left: 2, top: 4, width: 88, height: 20 }),
    });
    const entries = [entry(2), entry(0), entry(1)];
    const listen = vi.fn(),
      parent = {},
      port = { postMessage: vi.fn(), close: vi.fn() };
    new Function(
      "parent",
      "root",
      "getComputedStyle",
      "addEventListener",
      part,
    )(
      parent,
      { querySelectorAll: () => entries, contains: () => true },
      () => ({ visibility: "visible" }),
      listen,
    );
    const send = (source: object, index?: number) =>
      listen.mock.calls[0][1]({
        source,
        ports: [port],
        data: { type: "savia:tour", index },
      });
    send({});
    expect(port.postMessage).not.toHaveBeenCalled();
    send(parent);
    expect(port.postMessage).toHaveBeenCalledWith([
      { title: "Task 1", text: "Details" },
      { title: "Task 2", text: "Details" },
    ]);
    send(parent, 0);
    expect(port.postMessage).toHaveBeenLastCalledWith([2, 4, 88, 20]);
    send(parent, 30);
    expect(port.postMessage).toHaveBeenLastCalledWith(null);
  },
);

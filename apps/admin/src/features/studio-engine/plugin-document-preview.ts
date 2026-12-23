/** Accept only a file provided by the active sandbox. No credentials or URLs cross this bridge. */
export function openPluginDocument(port: MessagePort, active: () => boolean) {
  const decline = () => {
    port.postMessage(false);
    port.close();
  };
  if (
    !active() ||
    !navigator.userActivation?.isActive ||
    !window.isSecureContext ||
    typeof BroadcastChannel === "undefined"
  ) {
    decline();
    return;
  }
  const key = crypto.randomUUID();
  const pipe = new BroadcastChannel("savia-view-" + key);
  let ready = false,
    done = false;
  let file: File | null | undefined;
  const timer = setTimeout(close, 60_000);
  function close() {
    if (done) return;
    done = true;
    clearTimeout(timer);
    file = undefined;
    pipe.close();
    port.close();
  }
  function deliver() {
    if (done || !ready || file === undefined) return;
    pipe.postMessage(active() ? file : null);
    close();
  }
  pipe.onmessage = (e) => {
    if (e.data === "ready") {
      ready = true;
      deliver();
    }
  };
  port.onmessage = ({ data }) => {
    if (done || file !== undefined) return;
    file =
      active() &&
      data instanceof File &&
      data.size > 0 &&
      data.size <= 4 * 1024 * 1024 &&
      /\.(docx|pdf)$/i.test(data.name)
        ? data
        : null;
    deliver();
  };
  const opened = window.open("/office/index.html#read-" + key, "_blank");
  port.postMessage(!!opened);
  if (!opened) {
    close();
    return;
  }
  return close;
}

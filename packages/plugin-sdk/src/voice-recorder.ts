/** Open Savia's recorder during a user gesture. No microphone stream crosses the sandbox. */
export function recordVoiceNote(signal?: AbortSignal): Promise<File | null> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      resolve(null);
      return;
    }
    const { port1, port2 } = new MessageChannel();
    function close() {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      port1.close();
    }
    function abort() {
      port1.postMessage({ cancel: true });
      close();
      resolve(null);
    }
    const timeout = setTimeout(() => {
      port1.postMessage({ cancel: true });
      close();
      reject(
        new Error("Actualiza Savia para usar la grabadora o elige un audio."),
      );
    }, 5000);
    signal?.addEventListener("abort", abort, { once: true });
    port1.onmessage = ({ data }) => {
      if (data?.ready) {
        clearTimeout(timeout);
        return;
      }
      close();
      if (data?.error) reject(new Error(String(data.error)));
      else resolve(data?.file instanceof File ? data.file : null);
    };
    window.parent.postMessage({ ns: "savia-voice-v1" }, "*", [port2]);
  });
}

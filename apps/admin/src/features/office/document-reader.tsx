import { useEffect, useRef, useState } from "react";
import { loadOfficeEngine } from "./office-engine";

const base = "/office/runtime/pdfium-3.0.1/";
async function openPdf(bytes: Uint8Array) {
  const { PDFiumLibrary } = await import(
    /* @vite-ignore */ base + "index.esm.browser.js"
  );
  const library = await PDFiumLibrary.init({ wasmUrl: base + "pdfium.wasm" });
  const doc = await library.loadDocument(bytes);
  return {
    count: doc.getPageCount() as number,
    async paint(n: number) {
      const page = doc.getPage(n);
      try {
        const { originalWidth: w, originalHeight: h } = page.getOriginalSize();
        if (!(w > 0 && h > 0 && Number.isFinite(w + h))) throw Error();
        const scale = Math.min(2.6, 1600 / w, 2400 / h);
        const { data, width, height } = await page.render({
          scale,
          colorSpace: "RGBA",
        });
        return new ImageData(new Uint8ClampedArray(data), width, height);
      } finally {
        page.close();
      }
    },
    close() {
      doc.destroy();
      library.destroy();
    },
  };
}
export function DocumentReader({ channel }: { channel: string }) {
  const office = useRef<HTMLCanvasElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<Awaited<ReturnType<typeof openPdf>>>();
  const [title, setTitle] = useState("Savia · Vista previa");
  const [status, setStatus] = useState("Abriendo el archivo…");
  const [page, setPage] = useState(0),
    [zoom, setZoom] = useState(100);
  useEffect(() => {
    document.title = "Vista previa · Savia";
    let disposed = false;
    const pipe = new BroadcastChannel("savia-view-" + channel);
    const fail = () =>
      setStatus(
        "No se pudo mostrar el original. Vuelve a Mi expediente para leer el texto o descargarlo.",
      );
    const timer = setTimeout(() => {
      pipe.close();
      fail();
    }, 60000);
    pipe.onmessage = async ({ data: file }) => {
      pipe.close();
      clearTimeout(timer);
      try {
        if (
          !(file instanceof File) ||
          file.size > 4194304 ||
          !/[.](docx|pdf)$/i.test(file.name)
        )
          throw Error();
        setTitle(file.name);
        let bytes: Uint8Array = new Uint8Array(await file.arrayBuffer());
        if (/\.docx$/i.test(file.name)) {
          setStatus(
            "Cargando Savia Office… La primera apertura puede tardar unos minutos.",
          );
          const engine = await loadOfficeEngine(office.current!, {
            onDirty() {},
            onError: fail,
          });
          setStatus("Preparando las páginas de Word…");
          await engine.open(bytes, file.name, { readOnly: true });
          bytes = await engine.previewPdf!();
        }
        const result = await openPdf(bytes);
        if (!result.count) throw Error();
        if (disposed) result.close();
        else setPdf(result);
      } catch {
        fail();
      }
    };
    pipe.postMessage("ready");
    return () => {
      disposed = true;
      pipe.close();
      clearTimeout(timer);
    };
  }, [channel]);
  useEffect(() => () => pdf?.close(), [pdf]);
  useEffect(() => {
    if (!pdf) return;
    let stale = false;
    pdf
      .paint(page)
      .then((image) => {
        const el = canvas.current;
        if (!el || stale) return;
        el.width = image.width;
        el.height = image.height;
        el.getContext("2d")!.putImageData(image, 0, 0);
        paper.current?.scrollTo(0, 0);
        setStatus("");
      })
      .catch(() => setStatus("No se pudo mostrar esta página."));
    return () => {
      stale = true;
    };
  }, [pdf, page]);
  return (
    <main
      className="office-reader"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100dvh",
        background: "#eef3f1",
      }}
    >
      <header
        className="office-reader-header"
        style={{
          display: "flex",
          alignItems: "center",
          background: "white",
          gap: 10,
          padding: "8px 14px",
        }}
      >
        <strong
          style={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            flex: 1,
          }}
        >
          {title}
        </strong>
        <button onClick={() => window.close()}>Cerrar</button>
      </header>
      <div
        style={{
          position: "fixed",
          top: 0,
          left: "-2000px",
          width: 900,
          height: 900,
          pointerEvents: "none",
        }}
        aria-hidden="true"
      >
        <canvas
          id="qtcanvas"
          ref={office}
          style={{ width: "100%", height: "100%" }}
        />
      </div>
      <div
        className="office-reader-paper"
        ref={paper}
        style={{ overflow: "auto", flex: 1, padding: 8 }}
      >
        {status && (
          <p
            role="status"
            style={{
              margin: "20vh auto",
              maxWidth: 380,
              textAlign: "center",
              padding: 15,
              lineHeight: 1.6,
            }}
          >
            {status}
          </p>
        )}
        <canvas
          hidden={!!status}
          ref={canvas}
          aria-label={"Página " + (page + 1)}
          style={{
            display: status ? "none" : "block",
            margin: "0 auto",
            width: zoom + "%",
            maxWidth: zoom * 10,
            boxShadow: "0 2px 8px #10282020",
          }}
        />
      </div>
      {pdf && (
        <footer
          className="office-reader-controls"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexWrap: "wrap",
            gap: 6,
            padding: "8px 4px max(8px, env(safe-area-inset-bottom))",
            background: "white",
          }}
        >
          <div className="office-reader-control-group">
            <button
              aria-label="Página anterior"
              disabled={!page}
              onClick={() => setPage(page - 1)}
            >
              ←
            </button>
            <span aria-live="polite">
              Página {page + 1} de {pdf.count}
            </span>
            <button
              aria-label="Página siguiente"
              disabled={page + 1 >= pdf.count}
              onClick={() => setPage(page + 1)}
            >
              →
            </button>
          </div>
          <div className="office-reader-control-group" aria-label="Zoom">
            <button
              aria-label="Alejar"
              disabled={zoom <= 100}
              onClick={() => setZoom(zoom - 50)}
            >
              −
            </button>
            <button aria-label="Ajustar al ancho" onClick={() => setZoom(100)}>
              Zoom {zoom}%
            </button>
            <button
              aria-label="Acercar"
              disabled={zoom >= 300}
              onClick={() => setZoom(zoom + 50)}
            >
              +
            </button>
          </div>
        </footer>
      )}
    </main>
  );
}

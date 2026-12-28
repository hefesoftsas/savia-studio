import { useLayoutEffect, useRef, useState } from "react";
import { CircleHelp, X, ArrowRight, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages, useAppLocale } from "@/i18n/core";
import type { Step } from "./screen-guide";

const messages = {
  empty: [
    "Espera a que se cargue el contenido y vuelve a abrir la guía.",
    "Wait for the screen to load and reopen the guide.",
    "Aguarde o carregamento e abra o guia novamente.",
  ],
  tour: ["Guía rápida", "Quick tour", "Guia rápido"],
  guide: ["Guía", "Guide", "Guia"],
  close: ["Cerrar guía", "Close tour", "Fechar guia"],
  next: ["Siguiente", "Next", "Avançar"],
  back: ["Atrás", "Back", "Voltar"],
  done: ["Terminar", "Finish", "Concluir"],
} as const;

function center(target: HTMLElement, point: number) {
  for (let el = target.parentElement; el; el = el.parentElement) {
    if (
      el.scrollHeight > el.clientHeight &&
      /(auto|scroll)/.test(getComputedStyle(el).overflowY)
    ) {
      const before = el.scrollTop;
      el.scrollTop += point - innerHeight / 2;
      point -= el.scrollTop - before;
    }
  }
}
export function ScreenGuide({
  pathname,
  search,
}: {
  pathname: string;
  search: string;
}) {
  const locale = useAppLocale();
  return (
    <GuidedTour
      compact
      resolve={async (button) => {
        const root = button
          .closest("main")
          ?.querySelector<HTMLElement>("[data-tour-content]");
        if (!root) return [];
        const { screenSteps } = await import("./screen-guide");
        return button.isConnected && root.isConnected
          ? screenSteps(root, pathname, search, locale)
          : [];
      }}
    />
  );
}
export function GuidedTour({
  compact,
  resolve,
}: {
  compact?: boolean;
  resolve: (button: HTMLElement) => Step[] | Promise<Step[]>;
}) {
  const t = useMessages(messages);
  const [steps, setSteps] = useState<Step[]>([]);
  const [index, setIndex] = useState(0);
  const step = steps[index];
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const light = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(false);
  function start(button: HTMLElement) {
    function open(items: Step[]) {
      if (!button.isConnected) return;
      setIndex(0);
      setSteps(
        items.length
          ? items
          : [{ target: button, title: t("tour"), text: t("empty") }],
      );
      setLoading(false);
    }
    const result = resolve(button);
    if (Array.isArray(result)) open(result);
    else {
      setLoading(true);
      void result.then(open, () => open([]));
    }
  }
  useLayoutEffect(() => {
    const modal = dialog.current;
    if (!modal || !steps.length) return;
    const positions = new Map<HTMLElement, [number, number]>();
    for (const { target } of steps) {
      for (
        let el = target.parentElement;
        el && !positions.has(el);
        el = el.parentElement
      ) {
        positions.set(el, [el.scrollTop, el.scrollLeft]);
      }
    }
    modal.showModal();
    return () => {
      modal.close();
      positions.forEach(([top, left], el) => {
        el.scrollLeft = left;
        el.scrollTop = top;
      });
    };
  }, [steps]);
  useLayoutEffect(() => {
    if (!step) return;
    const { target } = step;
    let offset: DOMRect | undefined;
    let serial = 0;
    const box = panel.current!,
      ring = light.current!;
    function place() {
      if (!target.isConnected || !target.getClientRects().length) {
        setSteps([]);
        return;
      }
      const rect = target.getBoundingClientRect();
      const r = offset
        ? new DOMRect(
            rect.left + offset.left,
            rect.top + offset.top,
            offset.width,
            offset.height,
          )
        : rect;
      const { innerWidth: w, innerHeight: h } = window;
      const pad = offset ? 0 : 5;
      const left = Math.max(4, r.left - pad),
        top = Math.max(4, r.top - pad);
      const right = Math.min(w - 4, r.right + pad),
        bottom = Math.min(h - 4, r.bottom + pad, top + h * 0.45);
      Object.assign(ring.style, {
        left: left + "px",
        top: top + "px",
        width: right - left + "px",
        height: bottom - top + "px",
      });
      const below = h - bottom,
        above = top;
      box.style.maxHeight = Math.max(120, Math.max(below, above) - 26) + "px";
      box.style.left =
        Math.max(
          12,
          Math.min(
            w - box.offsetWidth - 12,
            (left + right - box.offsetWidth) / 2,
          ),
        ) + "px";
      box.style.top =
        Math.max(
          8,
          below >= above ? bottom + 12 : top - box.offsetHeight - 12,
        ) + "px";
    }
    function reveal() {
      if (step?.locate) {
        const attempt = ++serial;
        void step.locate().then((r) => {
          if (attempt !== serial) return;
          if (!r) {
            setSteps([]);
            return;
          }
          const frame = target.getBoundingClientRect();
          offset = new DOMRect(
            r.left - frame.left,
            r.top - frame.top,
            r.width,
            r.height,
          );
          center(target, r.top + Math.min(r.height, innerHeight * 0.45) / 2);
          place();
        });
        return;
      }
      target.scrollIntoView({
        block: "center",
        inline: "nearest",
        behavior: "instant",
      });
      const r = target.getBoundingClientRect();
      if (r.height > innerHeight * 0.45)
        center(target, r.top + innerHeight * 0.2);
      place();
    }
    reveal();
    const observer = new ResizeObserver((entries) => {
      if (
        step.locate &&
        offset &&
        entries.some((entry) => entry.target === target)
      )
        reveal();
      else place();
    });
    observer.observe(target);
    observer.observe(box);
    window.addEventListener("resize", reveal);
    window.addEventListener("scroll", place, true);
    return () => {
      serial++;
      observer.disconnect();
      window.removeEventListener("resize", reveal);
      window.removeEventListener("scroll", place, true);
    };
  }, [step]);
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={loading}
        title={t("tour")}
        aria-label={t("tour")}
        className={
          compact ? "size-8 px-0 text-muted-foreground" : "text-primary"
        }
        onClick={(e) => start(e.currentTarget)}
      >
        <CircleHelp aria-hidden />
        {compact ? (
          <span className="workspace-guide-label">{t("guide")}</span>
        ) : (
          t("tour")
        )}
      </Button>
      {step && (
        <dialog
          ref={dialog}
          aria-labelledby="access-step"
          aria-describedby="access-tip"
          onCancel={(e) => {
            e.preventDefault();
            setSteps([]);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setSteps([]);
          }}
          className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden overscroll-none border-0 bg-transparent p-0 text-foreground backdrop:bg-transparent"
        >
          <div
            ref={light}
            className="pointer-events-none absolute rounded-xl ring-2 ring-emerald-400 shadow-[0_0_0_200vmax_rgba(3,16,14,0.65)]"
          />
          <div
            ref={panel}
            className="absolute w-[min(22rem,calc(100%-24px))] overflow-auto overscroll-contain rounded-xl border bg-background p-4 shadow-xl"
          >
            <div className="flex items-center justify-between text-xs font-medium text-primary">
              <span>
                {step.source ?? t("tour")} · {index + 1} / {steps.length}
              </span>
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                aria-label={t("close")}
                onClick={() => setSteps([])}
              >
                <X />
              </Button>
            </div>
            <div aria-live="polite" aria-atomic="true">
              <h2 id="access-step" className="text-base font-semibold">
                {step.title}
              </h2>
              <p
                id="access-tip"
                className="mt-1 text-sm leading-relaxed text-muted-foreground"
              >
                {step.text}
              </p>
            </div>
            <div className="mt-4 flex items-center justify-between gap-2">
              <Button
                size="sm"
                variant="ghost"
                disabled={!index}
                onClick={() => setIndex(index - 1)}
              >
                <ArrowLeft />
                {t("back")}
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  index + 1 === steps.length
                    ? setSteps([])
                    : setIndex(index + 1)
                }
              >
                {index + 1 === steps.length ? t("done") : t("next")}
                <ArrowRight />
              </Button>
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}

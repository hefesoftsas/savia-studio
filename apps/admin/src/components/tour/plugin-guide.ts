import type { Step } from "./screen-guide";
import type { AppLocale } from "@/i18n/app-locale";

// A fresh reply port keeps plugin messages scoped to this request and frame.
function ask(frame: HTMLIFrameElement, index?: number): Promise<unknown> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const finish = (value: unknown) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 550);
    channel.port1.onmessage = (e) => finish(e.data);
    try {
      frame.contentWindow?.postMessage({ type: "savia:tour", index }, "*", [
        channel.port2,
      ]);
    } catch {
      finish(null);
    }
  });
}
export function pluginRect(frame: DOMRect, value: unknown) {
  if (
    !Array.isArray(value) ||
    value.length !== 4 ||
    !value.every(Number.isFinite)
  )
    return null;
  const [x, y, w, h] = value;
  const l = Math.max(0, x),
    top = Math.max(0, y),
    right = Math.min(frame.width, x + w),
    bottom = Math.min(frame.height, y + h);
  if (right <= l || bottom <= top) return null;
  return new DOMRect(frame.left + l, frame.top + top, right - l, bottom - top);
}
export async function pluginSteps(
  frame: HTMLIFrameElement,
  locale: AppLocale,
  description?: string,
): Promise<Step[]> {
  const data = await ask(frame);
  if (!Array.isArray(data) || data.length > 24) return [];
  const l = (es: string, en: string, pt: string) =>
    locale === "es" ? es : locale === "pt" ? pt : en;
  const defaults: Record<string, { title: string; text: string }> = {
    intro: {
      title: frame.title || l("Inicio", "Start", "Início"),
      text:
        description ||
        l(
          "Revisa la pantalla del plugin antes de continuar.",
          "Review this plugin screen before continuing.",
          "Revise a tela do plugin antes de continuar.",
        ),
    },
    tabs: {
      title: l("Secciones", "Sections", "Seções"),
      text: l(
        "Elige una pestaña para cambiar de herramienta dentro del plugin.",
        "Choose a tab to switch tools within this plugin.",
        "Selecione uma aba para trocar de ferramenta no plugin.",
      ),
    },
    search: {
      title: l("Buscar", "Search", "Buscar"),
      text: l(
        "Escribe una palabra clave para encontrar lo que necesitas.",
        "Enter a keyword to find what you need.",
        "Digite uma palavra para encontrar o que precisa.",
      ),
    },
    filter: {
      title: l("Opciones", "Options", "Opções"),
      text: l(
        "Abre el selector y revisa las opciones disponibles en esta vista.",
        "Open this control to review available options.",
        "Abra o seletor e confira as opções disponíveis.",
      ),
    },
    details: {
      title: l("Detalles", "Details", "Detalhes"),
      text: l(
        "Revisa los datos antes de hacer cambios.",
        "Review the details before making changes.",
        "Confira os dados antes de fazer alterações.",
      ),
    },
  };
  const steps: Step[] = [];
  for (const [index, value] of data.entries()) {
    const item =
      typeof value?.kind === "string" && Object.hasOwn(defaults, value.kind)
        ? defaults[value.kind]
        : value;
    if (
      typeof item?.title !== "string" ||
      typeof item.text !== "string" ||
      !item.title.trim() ||
      !item.text.trim()
    )
      continue;
    const prefix =
      locale === "es"
        ? "Guía del plugin"
        : locale === "pt"
          ? "Guia do plugin"
          : "Plugin guide";
    steps.push({
      target: frame,
      title: item.title.slice(0, 90),
      text: item.text.slice(0, 500),
      source: prefix,
      locate: async () => {
        const rect = await ask(frame, index);
        return pluginRect(frame.getBoundingClientRect(), rect);
      },
    });
  }
  return steps;
}

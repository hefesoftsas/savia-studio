// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChatQuestionForm, chatQuestions } from "@savia/plugin-ui/chat";
import { PluginLocaleProvider } from "@savia/studio-shared/plugin-locale-react";

afterEach(cleanup);
it("localizes question controls while preserving the supplied prompts", () => {
  render(
    <PluginLocaleProvider locale="en">
      <ChatQuestionForm questions={["What date?"]} onDraft={vi.fn()} />
    </PluginLocaleProvider>,
  );
  expect(
    screen.getByRole("button", { name: /Answer question ·/ }),
  ).toBeTruthy();
  expect(
    document.querySelector("textarea")?.closest("label")?.textContent,
  ).toContain("What date?");
  expect(screen.getByText("Add to message")).toBeTruthy();
});
it("groups numbered follow-ups and ignores quotations and code", () => {
  expect(
    chatQuestions(
      "1. **¿Hay contrato?** ¿Lo tienes?\n2) ¿Cuándo? Indica el día.\n> ¿Cita?\n~~~\n¿Código?\n~~~\n¿Qué falta?",
    ),
  ).toEqual([
    "¿Hay contrato? ¿Lo tienes?",
    "¿Cuándo? Indica el día.",
    "¿Qué falta?",
  ]);
  expect(chatQuestions("1. Guarda tus documentos.")).toEqual([]);
});
it("appends only answered prompts within the draft limit", () => {
  const onDraft = vi.fn();
  render(
    <ChatQuestionForm
      questions={["Fecha", "Horario"]}
      draft="Caso"
      maxLength={22}
      onDraft={onDraft}
    />,
  );
  const dialog = document.querySelector("dialog")!;
  dialog.showModal = () => dialog.setAttribute("open", "");
  dialog.close = () => dialog.removeAttribute("open");
  fireEvent.click(screen.getByText(/Responder preguntas ·/));
  const input = screen.getAllByRole("textbox")[1];
  const add = screen.getByText("Añadir al mensaje");
  fireEvent.change(input, { target: { value: "Demasiados caracteres" } });
  fireEvent.click(add);
  expect(onDraft).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "8 a 5" } });
  fireEvent.click(add);
  expect(onDraft).toHaveBeenCalledWith("Caso\n\nHorario\n8 a 5");
});

it("keeps dictation scoped to the chosen field and waits for approval", async () => {
  const voice = {
    record: vi.fn(async () => new File(["audio"], "test.wav")),
    transcribe: vi.fn(async (_file: File, approved: boolean) =>
      approved ? { text: "por la tarde" } : { notice: "Confirmar audio" },
    ),
  };
  const draft = vi.fn();
  render(
    <ChatQuestionForm
      questions={["Dónde", "Cuándo"]}
      voice={voice}
      onDraft={draft}
    />,
  );
  const dialog = document.querySelector("dialog")!;
  dialog.showModal = () => dialog.setAttribute("open", "");
  dialog.close = () => dialog.removeAttribute("open");
  fireEvent.click(screen.getByText(/Responder preguntas ·/));
  const fields = screen.getAllByRole("textbox");
  fireEvent.change(fields[1], { target: { value: "Lunes" } });
  fireEvent.click(screen.getByRole("button", { name: "Grabar respuesta 2" }));
  const consent = await screen.findByText("Autorizar y transcribir");
  expect(screen.getByText("Añadir al mensaje")).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent.click(consent);
  await screen.findByDisplayValue("Lunes por la tarde");
  expect(fields[0]).toHaveProperty("value", "");
  expect(voice.record).toHaveBeenCalledOnce();
  expect(draft).not.toHaveBeenCalled();
});

it("reveals the focused answer inside the list when the keyboard shrinks it", async () => {
  render(
    <ChatQuestionForm questions={["Fecha", "Horario"]} onDraft={vi.fn()} />,
  );
  const dialog = document.querySelector("dialog")!;
  dialog.setAttribute("open", "");
  const body = dialog.querySelector(".sv-questions-body")!;
  const field = screen.getAllByRole("textbox")[1];
  const rect = (top: number, height: number) =>
    new DOMRect(0, top, 300, height);
  vi.spyOn(body, "getBoundingClientRect").mockReturnValue(rect(0, 170));
  vi.spyOn(field, "getBoundingClientRect").mockReturnValue(rect(150, 60));
  vi.spyOn(field.closest("label")!, "getBoundingClientRect").mockReturnValue(
    rect(110, 100),
  );
  field.focus();
  fireEvent(window, new Event("resize"));
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(body.scrollTop).toBe(75);
  expect(dialog.scrollTop).toBe(0);
});

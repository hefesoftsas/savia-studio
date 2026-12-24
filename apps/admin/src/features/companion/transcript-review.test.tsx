import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { memoryStore, StoreContextProvider } from "ra-core";
import { afterEach, expect, it, vi } from "vitest";
import { TranscriptReview } from "./transcript-review";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const entries = [
  { text: "Café mañana", startSeconds: 65, source: "system" as const },
  { text: "Primera reunión", startSeconds: 2, source: "microphone" as const },
  { text: "Untimed note" },
];

function renderReview(locale = "en") {
  return render(
    <StoreContextProvider value={memoryStore({ locale })}>
      <TranscriptReview recordingName="../Meeting: notes" entries={entries} />
    </StoreContextProvider>,
  );
}

it("searches without regard to accents or case and clears the filter", () => {
  renderReview();
  fireEvent.click(screen.getByText("Transcript"));
  expect(screen.getByText("00:00:02 · Microphone")).toBeVisible();
  expect(screen.getByText("00:01:05 · System audio")).toBeVisible();
  const search = screen.getByRole("searchbox", { name: "Search transcript" });
  fireEvent.change(search, { target: { value: "CAFE" } });
  expect(screen.getByText("Café", { selector: "mark" })).toBeVisible();
  expect(
    screen.getByText("Café", { selector: "mark" }).parentElement,
  ).toHaveTextContent("Café mañana");
  expect(screen.queryByText("Primera reunión")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("1 matching entry");
  fireEvent.change(search, { target: { value: "missing" } });
  expect(screen.getByRole("status")).toHaveTextContent("No matching entries.");
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(search).toHaveValue("");
  expect(search).toHaveFocus();
  expect(screen.getByText("Primera reunión")).toBeVisible();
  expect(screen.getByText("Untimed note")).toBeVisible();
});

it("downloads the entire transcript in chronological order and revokes the URL", () => {
  vi.useFakeTimers();
  const create = vi.fn((_blob: Blob) => "blob:transcript");
  let parts: BlobPart[] = [];
  const OriginalBlob = Blob;
  vi.stubGlobal(
    "Blob",
    class extends OriginalBlob {
      constructor(blobParts: BlobPart[], options?: BlobPropertyBag) {
        super(blobParts, options);
        parts = blobParts;
      }
    },
  );
  const revoke = vi.fn();
  const OriginalURL = URL;
  vi.stubGlobal(
    "URL",
    class extends OriginalURL {
      static createObjectURL = create;
      static revokeObjectURL = revoke;
    },
  );
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => {});
  renderReview();
  fireEvent.click(screen.getByText("Transcript"));
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "cafe" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Download transcript (.txt)" }),
  );
  expect(click).toHaveBeenCalledOnce();
  const link = click.mock.instances[0] as HTMLAnchorElement;
  expect(link.download).toBe("-Meeting- notes-transcript.txt");
  expect(link.isConnected).toBe(false);
  const blob = create.mock.calls[0][0] as Blob;
  expect(blob.type).toBe("text/plain;charset=utf-8");
  const contents = parts.join("");
  expect(contents).toBe(
    "00:00:02 · Microphone\nPrimera reunión\n\n00:01:05 · System audio\nCafé mañana\n\nUntimed note",
  );
  vi.runAllTimers();
  expect(revoke).toHaveBeenCalledWith("blob:transcript");
});

it("shows the localized empty state without download controls", () => {
  render(
    <StoreContextProvider value={memoryStore({ locale: "pt" })}>
      <TranscriptReview recordingName="Empty" entries={[{ text: "" }]} />
    </StoreContextProvider>,
  );
  fireEvent.click(screen.getByText("Transcrição"));
  expect(screen.getByText("Nenhuma fala detectada.")).toBeVisible();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

it("localizes transcript controls and preserves user text", () => {
  renderReview("es");
  fireEvent.click(screen.getByText("Transcripción"));
  const search = screen.getByRole("searchbox", {
    name: "Buscar en la transcripción",
  });
  fireEvent.change(search, { target: { value: "REUNION" } });
  expect(screen.getByText("reunión", { selector: "mark" })).toBeVisible();
  expect(
    within(screen.getByText("00:00:02 · Micrófono").parentElement!).getByText(
      "reunión",
      { selector: "mark" },
    ).parentElement,
  ).toHaveTextContent("Primera reunión");
});

it("highlights literal matches while preserving combining accents and markup as text", () => {
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <TranscriptReview
        recordingName="Notes"
        entries={[{ text: "Cafe\u0301 [x] CAFÉ [x] <script>" }]}
      />
    </StoreContextProvider>,
  );
  fireEvent.click(screen.getByText("Transcript"));
  const search = screen.getByRole("searchbox");
  fireEvent.change(search, { target: { value: "cafe" } });
  const marks = screen.getAllByText(/cafe|café/i, { selector: "mark" });
  expect(marks.map((mark) => mark.textContent)).toEqual(["Cafe\u0301", "CAFÉ"]);
  fireEvent.change(search, { target: { value: "[x]" } });
  expect(screen.getAllByText("[x]", { selector: "mark" })).toHaveLength(2);
  expect(
    screen.getAllByText("[x]", { selector: "mark" })[0].parentElement,
  ).toHaveTextContent("Cafe\u0301 [x] CAFÉ [x] <script>");
});

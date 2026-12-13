import { defaultExporter, testDataProvider } from "ra-core";
import { expect, it, vi } from "vitest";

it("downloads quoted UTF-8 CSV under the resource name on first export", async () => {
  const download = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => {});
  const createObjectURL = vi.fn((_file: Blob) => "blob:csv-test");
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = createObjectURL;
    },
  );
  try {
    await defaultExporter(
      [{ id: 1, name: 'López, "Ana"' }],
      vi.fn(),
      testDataProvider(),
      "contacts",
    );
    expect(download).toHaveBeenCalledOnce();
    expect(download.mock.contexts[0]).toMatchObject({
      download: "contacts.csv",
      href: "blob:csv-test",
    });
    const blob = createObjectURL.mock.calls[0][0];
    const reader = new FileReader();
    const text = new Promise((resolve, reject) => {
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
    });
    reader.readAsText(blob);
    expect(await text).toBe('id,name\n1,"López, ""Ana"""');
  } finally {
    const anchor = download.mock.contexts[0];
    if (anchor instanceof HTMLAnchorElement) anchor.remove();
    download.mockRestore();
    vi.unstubAllGlobals();
  }
});

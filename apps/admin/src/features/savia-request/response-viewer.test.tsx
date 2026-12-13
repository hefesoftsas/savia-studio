import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ResponseViewer } from "./response-viewer";

afterEach(cleanup);

describe("ResponseViewer", () => {
  it("shows HTML previews as escaped text without executing markup", () => {
    render(
      <ResponseViewer
        debug={{
          method: "GET",
          origin: "https://example.test",
          headerNames: [],
          requestBytes: 0,
          responseBytes: 25,
          contentType: "text/html; charset=utf-8",
          headersMs: 10,
        }}
        textPreview={'<script>alert("x")</script><p>Hi</p>'}
      />,
    );
    expect(
      screen.getByText('<script>alert("x")</script><p>Hi</p>'),
    ).toBeVisible();
    expect(document.querySelector("script")).toBeNull();
    expect(document.querySelector("p")).toBeNull();
  });

  it("renders allowlisted raster images and isolates PDF previews", () => {
    const { rerender } = render(
      <ResponseViewer
        debug={{
          method: "GET",
          origin: "https://example.test",
          headerNames: [],
          requestBytes: 0,
          responseBytes: 1,
          contentType: "image/png",
          headersMs: 0,
        }}
        media={{ type: "image/png", base64: "eA==" }}
      />,
    );
    expect(screen.getByRole("img", { name: /image\/png/ })).toHaveAttribute(
      "src",
      "data:image/png;base64,eA==",
    );

    rerender(
      <ResponseViewer
        debug={{
          method: "GET",
          origin: "https://example.test",
          headerNames: [],
          requestBytes: 0,
          responseBytes: 1,
          contentType: "application/pdf",
          headersMs: 0,
        }}
        media={{ type: "application/pdf", base64: "eA==" }}
      />,
    );
    const frame = screen.getByTitle("Vista previa segura del PDF");
    expect(frame).toHaveAttribute("sandbox", "");
    expect(frame).toHaveAttribute("src", "data:application/pdf;base64,eA==");
  });

  it("refuses active SVG previews", () => {
    render(
      <ResponseViewer media={{ type: "image/svg+xml", base64: "PHN2Zz4=" }} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "no admite vista previa segura",
    );
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
});

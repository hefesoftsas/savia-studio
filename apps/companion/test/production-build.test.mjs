import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "vite";
import { JSDOM } from "jsdom";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const empty = { state: "idle", elapsedSeconds: 0, tracks: [], error: null };
const meetingId = "1f2c83ab-4d6e-4a10-9f71-c11a3f4d2e80";

function localMeeting(sessionId, name, createdAtMs, chunks = []) {
  return {
    sessionId,
    name,
    createdAtMs,
    state: "ready",
    elapsedSeconds: 2,
    chunks,
    uploadedOrigin: null,
    error: null,
    recovered: false,
  };
}

async function buildProductionScript() {
  // Bun sets NODE_ENV=test before discovery. Resolve React's production
  // entry, just like the signed release, while building this fixture.
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
  const artifact = await build({
    root,
    configFile: path.join(root, "vite.config.ts"),
    logLevel: "silent",
    // JSDOM evaluates a single classic script. Keep the production transforms
    // and inline the dynamically loaded Chat view for this harness.
    build: {
      write: false,
      modulePreload: false,
      rolldownOptions: { output: { format: "iife", codeSplitting: false } },
    },
  });
  return (Array.isArray(artifact) ? artifact[0] : artifact).output.find(
    (item) => item.type === "chunk",
  ).code;
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
}

// Each test gets a fresh window with the same production bundle.
let productionScript;
async function renderProduction(
  invoke,
  {
    uploadPermission = true,
    runnerKeys = false,
    mac = false,
    prepareWindow,
  } = {},
) {
  const script = await (productionScript ??= buildProductionScript());
  const dom = new JSDOM('<html><body><div id="root"></div></body></html>', {
    url: "http://localhost",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  if (mac)
    Object.defineProperty(dom.window.navigator, "platform", {
      value: "MacIntel",
    });
  dom.window.TextEncoder = TextEncoder;
  dom.window.TextDecoder = TextDecoder;
  dom.window.isTauri = true;
  dom.window.__TAURI_INTERNALS__ = {
    invoke: (command, args) => {
      if (command === "upload_permission_load") return uploadPermission;
      if (command === "runner_credential_load" && !runnerKeys) return null;
      return invoke(command, args);
    },
  };
  prepareWindow?.(dom.window);
  dom.window.eval(script);
  return dom;
}
async function until(predicate) {
  const deadline = Date.now() + 1500;
  while (!predicate() && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(predicate(), "Expected production behavior did not occur");
}

test("production app reads the saved credential and reconnects without rewriting it", async () => {
  const events = [];
  const dom = await renderProduction(async (command) => {
    events.push(command);
    if (command === "capture_status") return empty;
    if (command === "meeting_list") return [];
    if (command === "credential_load")
      return { origin: "https://savia.example", token: "savia_pat_test_only" };
    if (command === "companion_request") return { storageAvailable: true };
    throw new Error("Unexpected command");
  });
  try {
    await until(() => events.includes("companion_request"));
    assert.ok(events.includes("credential_load"));
    assert.equal(events.includes("credential_save"), false);
    assert.equal(events.includes("credential_clear"), false);
    await until(() =>
      dom.window.document.body.textContent.includes("Connected"),
    );
  } finally {
    dom.window.close();
  }
});

test("production app clears its busy state after native capture returns an error", async () => {
  const events = [];
  const dom = await renderProduction(async (command) => {
    events.push(command);
    if (command === "credential_load") return null;
    if (command === "capture_status") return empty;
    if (command === "meeting_list") return [];
    if (command === "start_capture")
      return {
        ...empty,
        state: "error",
        error: "Test capture failure",
        errorCode: "captureFailed",
      };
    throw new Error("Unexpected command");
  });
  try {
    await until(() => dom.window.document.querySelector(".new-meeting-button"));
    dom.window.document.querySelector(".new-meeting-button").click();
    await until(() => events.includes("start_capture"));
    await until(
      () => !dom.window.document.querySelector(".new-meeting-button").disabled,
    );
    assert.equal(
      dom.window.document.body.textContent.includes("Starting recording"),
      false,
    );
  } finally {
    dom.window.close();
  }
});

test("production app restores multiple local meetings and preserves them when starting another", async () => {
  const events = [];
  let meetings = [
    localMeeting(meetingId, "Quarterly review", 20),
    localMeeting("c6db1e4e-e192-4da2-a09e-5469b69f4450", "Design sync", 10),
  ];
  let activeStatus = empty;
  const dom = await renderProduction(async (command, args = {}) => {
    events.push({ command, args });
    if (command === "credential_load") return null;
    if (command === "capture_status") return activeStatus;
    if (command === "meeting_list") return meetings;
    if (command === "start_capture") {
      activeStatus = {
        ...empty,
        state: "recording",
        sessionId: args.sessionId,
        elapsedSeconds: 0,
        chunks: [],
        activeSources: ["microphone", "system"],
      };
      meetings = [
        {
          ...localMeeting(args.sessionId, args.name, 30),
          state: "recording",
        },
        ...meetings,
      ];
      return activeStatus;
    }
    if (command === "meeting_remove") return activeStatus;
    if (command === "meeting_select") return empty;
    if (command === "read_preview_chunk")
      return { base64Pcm: "AA==", sampleRate: 48_000 };
    throw new Error(`Unexpected command: ${command}`);
  });
  try {
    await until(
      () =>
        dom.window.document.body.textContent.includes("Quarterly review") &&
        dom.window.document.body.textContent.includes("Design sync"),
    );
    assert.equal(
      events.some(
        ({ command, args }) =>
          command === "companion_request" &&
          ["sessioncreate", "sessionchunk", "sessionfinalize"].includes(
            args.operation,
          ),
      ),
      false,
      "restoring meetings must not upload automatically",
    );

    const newMeeting = dom.window.document.querySelector(".new-meeting-button");
    assert.ok(newMeeting, "the inbox must offer a separate new-meeting action");
    newMeeting.click();
    await until(() =>
      events.some((event) => event.command === "start_capture"),
    );
    await until(() => meetings.length === 3);
    await until(
      () =>
        dom.window.document.body.textContent.includes("Quarterly review") &&
        dom.window.document.body.textContent.includes("Design sync"),
    );
    assert.equal(
      events.some((event) => event.command === "meeting_remove"),
      false,
    );
    assert.equal(
      events.some(
        ({ command, args }) =>
          command === "companion_request" &&
          ["sessioncreate", "sessionchunk", "sessionfinalize"].includes(
            args.operation,
          ),
      ),
      false,
      "starting a meeting must not upload it or the existing meetings",
    );
  } finally {
    dom.window.close();
  }
});

test("a previously accepted permission stays remembered without starting an upload on restart", async () => {
  const events = [];
  const meetings = [
    localMeeting(meetingId, "Quarterly review", 20),
    localMeeting("c6db1e4e-e192-4da2-a09e-5469b69f4450", "Design sync", 10),
  ];
  const dom = await renderProduction(async (command, args = {}) => {
    events.push({ command, args });
    if (command === "credential_load") return null;
    if (command === "capture_status") return empty;
    if (command === "meeting_list") return meetings;
    if (command === "read_preview_chunk")
      return { base64Pcm: "AA==", sampleRate: 48_000 };
    throw new Error(`Unexpected command: ${command}`);
  });
  try {
    await until(
      () =>
        dom.window.document.body.textContent.includes("Quarterly review") &&
        dom.window.document.body.textContent.includes("Design sync"),
    );
    assert.equal(
      dom.window.document.querySelector(".permission-disclaimer"),
      null,
      "a remembered acceptance should not show the first-run notice again",
    );
    assert.equal(
      dom.window.document.querySelectorAll(
        'input[type="checkbox"]:not(.runner-remember input)',
      ).length,
      0,
      "a remembered acceptance should not require per-upload checkboxes",
    );
    assert.equal(
      events.some(
        ({ command, args }) =>
          command === "companion_request" && args.operation === "sessioncreate",
      ),
      false,
      "restoring the app must never start an upload automatically",
    );
    assert.equal(
      events.some((event) => event.command === "upload_permission_save"),
      false,
      "loading remembered permission must not rewrite it on startup",
    );
  } finally {
    dom.window.close();
  }
});

test("production app requires a one-time permission notice before explicit per-meeting upload and marks only after finalize", async () => {
  const events = [];
  const chunk = {
    source: "microphone",
    sequence: 0,
    startSeconds: 0,
    durationSeconds: 2,
    bytes: 100,
    sampleRate: 48_000,
  };
  const target = localMeeting(meetingId, "Quarterly review", 20, [chunk]);
  const other = localMeeting(
    "c6db1e4e-e192-4da2-a09e-5469b69f4450",
    "Design sync",
    10,
    [chunk],
  );
  const selectedStatus = {
    ...empty,
    state: "ready",
    sessionId: meetingId,
    elapsedSeconds: 2,
    chunks: [chunk],
    tracks: [
      {
        source: "microphone",
        durationSeconds: 2,
        sampleRate: 48_000,
        bytes: 100,
      },
    ],
    recovered: true,
  };
  let finalizeAttempts = 0;
  let uploadedMeeting = null;
  const permissionSaves = [];
  const dom = await renderProduction(
    async (command, args = {}) => {
      events.push({ command, args });
      if (command === "credential_load")
        return {
          origin: "https://savia.example",
          token: "savia_pat_test_only",
        };
      if (command === "capture_status") return empty;
      if (command === "meeting_list")
        return [
          uploadedMeeting
            ? { ...target, uploadedOrigin: uploadedMeeting.origin }
            : target,
          other,
        ];
      if (command === "meeting_select") return selectedStatus;
      if (command === "meeting_rename") return undefined;
      if (command === "read_capture_chunk")
        return { base64: "T2dnUw==", format: "ogg" };
      if (command === "meeting_mark_uploaded") {
        uploadedMeeting = args;
        return undefined;
      }
      if (command === "upload_permission_save") {
        permissionSaves.push(args);
        return undefined;
      }
      if (command === "meeting_remove") return empty;
      if (command === "read_preview_chunk")
        return { base64Pcm: "AA==", sampleRate: 48_000 };
      if (command === "companion_request") {
        if (args.operation === "capabilities")
          return {
            storageAvailable: true,
            grantedRecordingScopes: ["recordings:upload"],
            maxCompressedAudioBytes: 10_000_000,
            audioFormats: ["ogg"],
            sttModel: "test",
            summaryModel: "test",
            maxDurationSeconds: 3600,
            maxAudioBytes: 10_000_000,
            privacyRouting: "test",
          };
        if (args.operation === "sessioncreate")
          return { id: args.body.id, state: "uploading", chunks: [] };
        if (args.operation === "sessionchunk") return { accepted: true };
        if (args.operation === "sessionfinalize") {
          finalizeAttempts++;
          if (finalizeAttempts === 1) throw new Error("finalize failed");
          return {
            id: finalizeAttempts === 2 ? other.sessionId : meetingId,
            state: "ready",
            durationSeconds: args.body.payload.durationSeconds,
            chunks: [chunk],
          };
        }
      }
      throw new Error(`Unexpected command: ${command}`);
    },
    { uploadPermission: false },
  );
  try {
    await until(
      () =>
        dom.window.document.body.textContent.includes("Quarterly review") &&
        dom.window.document.body.textContent.includes("Design sync"),
    );
    const targetRow = [
      ...dom.window.document.querySelectorAll(".meeting-row"),
    ].find((row) => row.textContent.includes("Quarterly review"));
    const uploadButton = targetRow?.querySelector(".meeting-row__upload");
    assert.ok(
      uploadButton,
      "each local meeting must have its own upload action",
    );
    uploadButton.click();
    await until(() =>
      dom.window.document.body.textContent.includes(
        "Recording and upload permission",
      ),
    );
    assert.equal(
      events.some(
        ({ command, args }) =>
          command === "companion_request" && args.operation === "sessioncreate",
      ),
      false,
      "the notice must be shown before any upload begins",
    );
    const accept = dom.window.document.querySelector(".permission-accept");
    assert.ok(accept, "the notice must offer an explicit acceptance action");
    accept.click();
    await until(() => permissionSaves.length === 1);
    assert.equal(permissionSaves[0].accepted, true);
    await until(
      () => !dom.window.document.querySelector(".permission-disclaimer"),
    );
    assert.equal(
      events.some(
        ({ command, args }) =>
          command === "companion_request" && args.operation === "sessioncreate",
      ),
      false,
      "accepting the notice alone must not upload a meeting",
    );

    const rowUpload = () => targetRow.querySelector(".meeting-row__upload");
    rowUpload().click();
    await until(() => finalizeAttempts === 1);
    const targetSelection = events.findIndex(
      ({ command, args }) =>
        command === "meeting_select" && args.sessionId === meetingId,
    );
    const firstChunkRead = events.findIndex(
      ({ command, args }) =>
        command === "read_capture_chunk" && args.sessionId === meetingId,
    );
    const firstSessionChunk = events.findIndex(
      ({ command, args }) =>
        command === "companion_request" &&
        args.operation === "sessionchunk" &&
        args.body.sessionId === meetingId,
    );
    assert.ok(targetSelection >= 0, "row upload selects its meeting first");
    assert.ok(targetSelection < firstChunkRead);
    assert.ok(firstChunkRead < firstSessionChunk);
    await until(() => !rowUpload().disabled);
    assert.equal(
      uploadedMeeting,
      null,
      "failed finalization must not mark the local copy uploaded",
    );

    rowUpload().click();
    await until(() => finalizeAttempts === 2);
    await until(() => uploadedMeeting !== null || !rowUpload().disabled);
    assert.equal(
      uploadedMeeting,
      null,
      "a different session acknowledgment must leave the draft available",
    );

    rowUpload().click();
    await until(() => uploadedMeeting !== null);
    assert.equal(uploadedMeeting.sessionId, meetingId);
    const created = events.filter(
      ({ command, args }) =>
        command === "companion_request" && args.operation === "sessioncreate",
    );
    assert.equal(
      created.length,
      3,
      "only the explicitly selected meeting is retried",
    );
    assert.equal(created[0].args.body.id, meetingId);
    const successfulFinalize = events.findLastIndex(
      ({ command, args }) =>
        command === "companion_request" && args.operation === "sessionfinalize",
    );
    const markedUploaded = events.findIndex(
      (event) => event.command === "meeting_mark_uploaded",
    );
    assert.ok(
      markedUploaded > successfulFinalize,
      "the local status follows successful server finalization",
    );
    assert.equal(
      events.some((event) => event.command === "meeting_remove"),
      false,
    );
  } finally {
    dom.window.close();
  }
});

test("confirms the bytes of saved segments before resuming a desktop upload", async () => {
  const chunks = [0, 1].map((sequence) => ({
    source: "microphone",
    sequence,
    startSeconds: sequence,
    durationSeconds: 1,
    bytes: 3,
    sampleRate: 48_000,
  }));
  const meeting = localMeeting(meetingId, "Quarterly review", 20, chunks);
  let storedHash =
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  const sentSegments = [];
  let finalizations = 0;
  let markedUploaded = false;
  const dom = await renderProduction(async (command, args = {}) => {
    if (command === "capture_status") return { ...meeting, tracks: [] };
    if (command === "meeting_list") return [meeting];
    if (command === "credential_load")
      return { origin: "https://savia.example", token: "savia_pat_test_only" };
    if (command === "read_capture_chunk")
      return { base64: args.sequence === 0 ? "YWJj" : "ZGVm", format: "ogg" };
    if (command === "meeting_mark_uploaded") {
      markedUploaded = true;
      return;
    }
    if (command === "companion_request") {
      if (args.operation === "capabilities") return { storageAvailable: true };
      if (args.operation === "sessioncreate")
        return {
          id: meetingId,
          state: "uploading",
          chunks: [{ ...chunks[1], format: "ogg", sha256: storedHash }],
        };
      if (args.operation === "sessionchunk") {
        sentSegments.push(args.body.payload.sequence);
        return { accepted: true };
      }
      if (args.operation === "sessionfinalize") {
        finalizations++;
        return { id: meetingId, state: "ready", durationSeconds: 2, chunks };
      }
    }
    throw new Error(`Unexpected command: ${command}`);
  });
  try {
    const upload = () =>
      dom.window.document.querySelector(".meeting-row__upload");
    await until(() => upload() && !upload().disabled);
    upload().click();
    await until(() =>
      dom.window.document.body.textContent.includes(
        "Saved audio differs from this draft. Review the saved session in Savia.",
      ),
    );
    assert.deepEqual(sentSegments, []);
    assert.equal(finalizations, 0);
    assert.equal(markedUploaded, false);

    storedHash =
      "cb8379ac2098aa165029e3938a51da0bcecfc008fd6795f401178647f96c5b34";
    upload().click();
    await until(() => markedUploaded);
    assert.deepEqual(sentSegments, [0]);
    assert.equal(finalizations, 1);
  } finally {
    dom.window.close();
  }
});

test("meeting names are saved explicitly with trimming and cancelled without a native write", async () => {
  const events = [];
  let meetings = [
    localMeeting(meetingId, "Quarterly review", 20),
    localMeeting("c6db1e4e-e192-4da2-a09e-5469b69f4450", "Design sync", 10),
  ];
  const statuses = new Map(
    meetings.map((meeting) => [
      meeting.sessionId,
      {
        ...empty,
        state: "ready",
        sessionId: meeting.sessionId,
        elapsedSeconds: 2,
        tracks: [
          {
            source: "microphone",
            durationSeconds: 2,
            sampleRate: 48_000,
            bytes: 100,
          },
        ],
        chunks: [],
      },
    ]),
  );
  let resolveFirstRename;
  const dom = await renderProduction(async (command, args = {}) => {
    events.push({ command, args });
    if (command === "credential_load") return null;
    if (command === "capture_status") return empty;
    if (command === "meeting_list") return meetings;
    if (command === "meeting_select") return statuses.get(args.sessionId);
    if (command === "meeting_rename") {
      meetings = meetings.map((meeting) =>
        meeting.sessionId === args.sessionId
          ? { ...meeting, name: args.name }
          : meeting,
      );
      return undefined;
    }
    if (command === "read_preview_chunk")
      return { base64Pcm: "AA==", sampleRate: 48_000 };
    throw new Error(`Unexpected command: ${command}`);
  });
  try {
    await until(
      () =>
        dom.window.document.querySelectorAll(".meeting-row__select").length ===
        2,
    );
    dom.window.document.querySelectorAll(".meeting-row__select")[0].click();
    await until(() =>
      dom.window.document.querySelector(".meeting-row.is-selected"),
    );
    const selectedRow = () =>
      dom.window.document.querySelector(".meeting-row.is-selected");
    const setInputValue = (value) => {
      const input = selectedRow().querySelector(
        'input[aria-label="Session name"]',
      );
      assert.ok(input, "the selected row should expose its inline name editor");
      Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        "value",
      ).set.call(input, value);
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      return input;
    };

    await until(() => selectedRow().querySelector(".meeting-row__edit"));
    selectedRow().querySelector(".meeting-row__edit").click();
    await until(() =>
      selectedRow().querySelector('input[aria-label="Session name"]'),
    );
    let input = setInputValue("  Quarterly review: Final  ");
    input.focus();
    selectedRow().querySelector(".meeting-name-save").click();
    await until(() =>
      events.some((event) => event.command === "meeting_rename"),
    );
    assert.equal(
      events.find((event) => event.command === "meeting_rename").args.sessionId,
      meetingId,
    );
    assert.equal(
      events.find((event) => event.command === "meeting_rename").args.name,
      "Quarterly review: Final",
    );
    await until(
      () => !selectedRow().querySelector('input[aria-label="Session name"]'),
    );
    await until(() =>
      selectedRow().textContent.includes("Quarterly review: Final"),
    );

    selectedRow().querySelector(".meeting-row__edit").click();
    await until(() =>
      selectedRow().querySelector('input[aria-label="Session name"]'),
    );
    input = setInputValue("Cancelled title");
    selectedRow().querySelector(".meeting-name-cancel").click();
    await until(
      () => !selectedRow().querySelector('input[aria-label="Session name"]'),
    );
    assert.equal(
      events.filter((event) => event.command === "meeting_rename").length,
      1,
    );
    assert.ok(selectedRow().textContent.includes("Quarterly review: Final"));

    selectedRow().querySelector(".meeting-row__edit").click();
    await until(() =>
      selectedRow().querySelector('input[aria-label="Session name"]'),
    );
    input = setInputValue("Escape cancelled title");
    input.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await until(
      () => !selectedRow().querySelector('input[aria-label="Session name"]'),
    );
    assert.equal(
      events.filter((event) => event.command === "meeting_rename").length,
      1,
    );
    assert.ok(selectedRow().textContent.includes("Quarterly review: Final"));

    selectedRow().querySelector(".meeting-row__edit").click();
    await until(() =>
      selectedRow().querySelector('input[aria-label="Session name"]'),
    );
    input = setInputValue("Quarterly review keyboard");
    input.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    // JSDOM does not synthesize the browser's implicit form submission for
    // Enter in a text input, so submit the same form event explicitly.
    input.form.requestSubmit();
    await until(
      () =>
        events.filter((event) => event.command === "meeting_rename").length ===
        2,
    );
    assert.equal(
      events.filter((event) => event.command === "meeting_rename")[1].args
        .sessionId,
      meetingId,
    );
    assert.equal(
      events.filter((event) => event.command === "meeting_rename")[1].args.name,
      "Quarterly review keyboard",
    );
    assert.ok(
      selectedRow().querySelector(".meeting-row__edit"),
      "the edit action should remain available",
    );
  } finally {
    dom.window.close();
  }
});

test("a tooltip stays visible on click and dismisses with Escape", async () => {
  const dom = await renderProduction(async (command) => {
    if (command === "capture_status") return empty;
    if (command === "meeting_list") return [];
    if (command === "credential_load") return null;
    throw new Error("Unexpected command");
  });
  try {
    await until(() => dom.window.document.querySelector(".settings-toggle"));
    dom.window.document.querySelector(".settings-toggle").click();
    await until(() =>
      dom.window.document.querySelector(
        'button[aria-label="Savia app address"]',
      ),
    );
    const help = dom.window.document.querySelector(
      'button[aria-label="Savia app address"]',
    );
    help.click();
    await until(() => dom.window.document.querySelector('[role="tooltip"]'));
    help.click();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(
      dom.window.document.querySelector('[role="tooltip"]'),
      "click must not immediately hide hovered or focused help",
    );
    dom.window.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { key: "Escape" }),
    );
    await until(() => !dom.window.document.querySelector('[role="tooltip"]'));
  } finally {
    dom.window.close();
  }
});

test("Runner refreshes enabled workspace sections while connected without restarting", async () => {
  let sections = ["pages", "my-day", "pages", "https://untrusted.example"];
  const opened = [];
  const dom = await renderProduction(
    async (command, args) => {
      if (command === "capture_status") return empty;
      if (command === "meeting_list") return [];
      if (command === "credential_load") return null;
      if (command === "open_savia") {
        opened.push(args);
        return;
      }
      if (command === "companion_request" && args.operation === "runnerjobs") {
        if (sections === null) throw new Error("Expired key");
        return { data: [], sections };
      }
      throw new Error("Unexpected command " + command);
    },
    {
      prepareWindow: (win) => {
        const original = win.setInterval.bind(win);
        win.setInterval = (callback, delay, ...args) =>
          original(callback, delay === 10000 ? 25 : delay, ...args);
      },
    },
  );
  try {
    const { document, HTMLInputElement, Event } = dom.window;
    const setValue = (input, value) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      ).set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const nav = () => document.querySelector(".companion-views");
    const links = () => [...document.querySelectorAll(".runner-sections a")];
    await until(() => nav());
    nav().lastElementChild.click();
    const form = document.querySelector(".runner-panel form");
    setValue(form.querySelector('[type="url"]'), "https://workspace.example");
    setValue(form.querySelector('[type="password"]'), "test-only");
    await until(() => !form.querySelector('button[type="submit"]').disabled);
    form.querySelector('button[type="submit"]').click();
    await until(() => links().length === 2);
    assert.deepEqual(
      links().map((link) => link.hash),
      ["#/my-day", "#/pages"],
    );
    assert.equal(nav().children.length, 2);
    assert.ok(nav().querySelector(".chat-tab"));
    links()[1].click();
    await until(() => opened.length === 1);
    assert.equal(opened[0].origin, "https://workspace.example");
    assert.equal(opened[0].section, "pages");
    assert.equal(Object.hasOwn(opened[0], "token"), false);
    sections = ["bookings", "companion-recordings"];
    await until(
      () =>
        links()
          .map((link) => link.hash)
          .join(",") === "#/bookings,#/companion-recordings?tab=sessions",
    );
    assert.deepEqual(
      links().map((link) => link.hash),
      ["#/bookings", "#/companion-recordings?tab=sessions"],
    );
    nav().firstElementChild.click();
    sections = [];
    await until(() => links().length === 0);
    sections = ["pages"];
    dom.window.dispatchEvent(new Event("focus"));
    await until(() => links().length === 1);
    sections = null;
    dom.window.dispatchEvent(new Event("focus"));
    await until(() => links().length === 0);
    sections = ["my-day"];
    dom.window.dispatchEvent(new Event("focus"));
    await until(() => links().length === 1);
    document.querySelector(".runner-change").click();
    await until(() => document.querySelector(".runner-panel form"));
    setValue(
      document.querySelector('.runner-panel input[type="url"]'),
      "https://other.example",
    );
    await until(() => links().length === 0);
  } finally {
    dom.window.close();
  }
});

test("Runner health export copies only safe fields and reports clipboard outcomes", async () => {
  let copied;
  let shouldFail = false;
  const dom = await runnerWindow(
    async (command, args) => {
      if (command === "runner_credential_load") return null;
      if (command === "companion_request" && args.operation === "runnerjobs")
        return { data: [], sections: [] };
    },
    false,
    (win) => {
      Object.defineProperty(win.navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (value) => {
            if (shouldFail) throw new Error("simulated clipboard denial");
            copied = value;
          },
        },
      });
    },
  );
  try {
    const { document, HTMLInputElement, Event } = dom.window;
    const nav = () => document.querySelector(".companion-views");
    await until(() => nav());
    nav().lastElementChild.click();
    const panel = () => document.querySelector(".runner-panel");
    const form = () => panel().querySelector("form");
    const setValue = (input, value) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      ).set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    setValue(form().querySelector('[type="url"]'), runnerServer);
    setValue(form().querySelector('[type="password"]'), "synthetic-secret");
    await until(() => !form().querySelector('button[type="submit"]').disabled);
    form().querySelector('button[type="submit"]').click();
    await until(() => panel().querySelector(".runner-health button"));

    panel().querySelector(".runner-health button").click();
    await until(() => panel().textContent.includes("copied to clipboard"));
    const exported = JSON.parse(copied);
    assert.equal(exported.format, "savia-runner-health-v1");
    assert.deepEqual(
      exported.events.map(({ kind }) => kind),
      ["connected"],
    );
    assert.deepEqual(Object.keys(exported.events[0]), ["kind", "at"]);
    assert.equal(Number.isSafeInteger(exported.events[0].at), true);
    assert.equal(copied.includes("synthetic-secret"), false);
    assert.doesNotMatch(copied, /runner\.example/);

    shouldFail = true;
    panel().querySelector(".runner-health button").click();
    await until(() => panel().querySelector(".runner-health [role=alert]"));
  } finally {
    dom.window.close();
  }
});

test("disabling Recordings lets an active capture finish and preserves local meetings", async () => {
  let recordingEnabled = false;
  let capturing = true;
  const commands = [];
  const dom = await renderProduction(async (command) => {
    commands.push(command);
    if (command === "capture_status")
      return capturing
        ? { ...empty, state: "recording", sessionId: meetingId }
        : empty;
    if (command === "stop_capture") {
      capturing = false;
      return empty;
    }
    if (command === "meeting_list")
      return [localMeeting(meetingId, "Local review", 20)];
    if (command === "credential_load")
      return { origin: "https://savia.example", token: "savia_pat_test_only" };
    if (command === "companion_request")
      return { storageAvailable: true, recordingEnabled };
    throw new Error("Unexpected command " + command);
  });
  try {
    const { document, Event } = dom.window;
    const nav = () => document.querySelector(".companion-views");
    await until(
      () =>
        document.body.textContent.includes("Connected") &&
        document.querySelector(".capture-dock .primary-action"),
    );
    assert.equal(nav().children.length, 3);
    document.querySelector(".capture-dock .primary-action").click();
    await until(() => !capturing && nav().children.length === 2);
    assert.equal(document.querySelector(".runner-panel").hidden, false);
    recordingEnabled = true;
    dom.window.dispatchEvent(new Event("focus"));
    await until(() => nav().children.length === 3);
    nav().firstElementChild.click();
    await until(() => document.body.textContent.includes("Local review"));
    assert.equal(commands.includes("meeting_delete"), false);
  } finally {
    dom.window.close();
  }
});

const runnerServer = "https://runner.example";
function runnerWindow(handle, mac = false, prepareWindow) {
  return renderProduction(
    async (command, args) => {
      if (command === "capture_status") return empty;
      if (command === "meeting_list") return [];
      if (command === "credential_load") return null;
      return handle(command, args);
    },
    { runnerKeys: true, mac, prepareWindow },
  );
}

function changeRunnerField(input, value) {
  const view = input.ownerDocument.defaultView;
  Object.getOwnPropertyDescriptor(
    view.HTMLInputElement.prototype,
    "value",
  ).set.call(input, value);
  input.dispatchEvent(new view.Event("input", { bubbles: true }));
}

const pairCode = "abcd1234abcd1234";
const followUpCode = "dcba4321dcba4321";
const oldKey = {
  origin: runnerServer,
  token: "test-current",
  resume: true,
  renewalCode: pairCode,
};
const promotedKey = {
  ...oldKey,
  token: "test-promoted",
  renewalCode: followUpCode,
};
function renewalInventory(state, code, due = false) {
  const expiresAt = new Date(
    Date.now() + (due ? 1 : 30) * 86400000,
  ).toISOString();
  return {
    data: [],
    sections: [],
    credentialExpiresAt: expiresAt,
    credentialRenewal: { state, expiresAt, code, due },
  };
}

test("Runner stages a renewal only on request and displays the local code for owner approval", async () => {
  let approved = false;
  const actions = [];
  const dom = await runnerWindow(async (command, args) => {
    if (command === "runner_credential_load")
      return { origin: runnerServer, token: oldKey.token };
    if (command === "runner_credential_renewal") {
      actions.push(args.action);
      return oldKey;
    }
    if (command === "companion_request" && args.operation === "runnerjobs")
      return approved
        ? renewalInventory("enabled", pairCode)
        : renewalInventory("available");
  });
  try {
    const { document, Event } = dom.window;
    const request = () => document.querySelector(".runner-request-renewal");
    const renewal = () => document.querySelector(".runner-renewal");
    await until(request);
    assert.deepEqual(actions, []);
    request().click();
    await until(
      () => renewal()?.querySelector("code")?.textContent === pairCode,
    );
    assert.match(renewal().textContent, /15 minutes/);
    assert.ok(!renewal().textContent.includes(oldKey.token));
    approved = true;
    dom.window.dispatchEvent(new Event("focus"));
    await until(() =>
      renewal()?.textContent.includes("Automatic renewal enabled"),
    );
    assert.equal(renewal().querySelector("code"), null);
    assert.deepEqual(actions, ["request"]);
  } finally {
    dom.window.close();
  }
});

test("Runner never activates early, pending or foreign successors", async () => {
  for (const inventory of [
    renewalInventory("pending", pairCode, true),
    renewalInventory("enabled", pairCode, false),
    renewalInventory("enabled", followUpCode, true),
    renewalInventory("available"),
  ]) {
    const actions = [];
    const dom = await runnerWindow(async (command, args) => {
      if (command === "runner_credential_load") return oldKey;
      if (command === "runner_ai_ready") return false;
      if (command === "runner_credential_renewal") actions.push(args.action);
      if (command === "companion_request") {
        if (args.operation === "runnerjobs") return inventory;
        actions.push(args.operation);
        return { data: null };
      }
    });
    try {
      await until(() => actions.includes("runnerclaim"));
      assert.deepEqual(actions, ["runnerclaim"]);
    } finally {
      dom.window.close();
    }
  }
});

test("Runner verifies the promoted key before claiming, including a lost response and cold recovery", async () => {
  for (const mode of ["normal", "lost", "restart"]) {
    let committed = mode === "restart";
    const events = [];
    const dom = await runnerWindow(async (command, args) => {
      if (command === "runner_credential_load")
        return { ...oldKey, renewalPending: committed };
      if (command === "runner_ai_ready") return false;
      if (command === "runner_credential_renewal") {
        events.push(args.action);
        assert.equal(args.code, pairCode);
        assert.equal(args.origin, runnerServer);
        assert.equal(args.token, oldKey.token);
        if (args.action === "rotate") {
          committed = true;
          if (mode === "lost") throw new Error("response lost");
        }
        return promotedKey;
      }
      if (command === "companion_request") {
        events.push(
          args.operation + (args.token === oldKey.token ? "-old" : "-new"),
        );
        if (args.operation === "runnerjobs") {
          if (args.token === oldKey.token && committed)
            throw "RUNNER_CREDENTIAL_REJECTED";
          return committed
            ? renewalInventory("enabled", followUpCode)
            : renewalInventory("enabled", pairCode, true);
        }
        return { data: null };
      }
    });
    try {
      await until(() => events.includes("runnerclaim-new"));
      assert.deepEqual(events, [
        "runnerjobs-old",
        ...(mode === "restart" ? [] : ["rotate"]),
        ...(mode === "lost" ? ["runnerjobs-old"] : []),
        ...(mode === "normal" ? [] : ["recover"]),
        "runnerjobs-new",
        "runnerclaim-new",
      ]);
      assert.equal(
        dom.window.document.querySelector(".runner-expiration"),
        null,
      );
      assert.equal(
        dom.window.document.querySelector(".runner-option input").checked,
        true,
      );
    } finally {
      dom.window.close();
    }
  }
});

test("Runner finishes a leased diagnostic on its original key before a newly due rotation", async () => {
  const events = [];
  let finish;
  let due = false;
  const dom = await runnerWindow(
    async (command, args) => {
      if (command === "runner_credential_load") return oldKey;
      if (command === "runner_ai_ready") return false;
      if (command === "runner_metadata") {
        await new Promise((resolve) => {
          finish = resolve;
        });
        return { platform: "macos", arch: "aarch64", version: "0.1.0" };
      }
      if (command === "runner_credential_renewal") {
        events.push(args.action);
        return promotedKey;
      }
      if (command !== "companion_request") return;
      const promoted = args.token === promotedKey.token;
      if (args.operation === "runnerjobs") {
        if (due && !promoted) events.push("due");
        return renewalInventory(
          "enabled",
          promoted ? followUpCode : pairCode,
          !promoted && due,
        );
      }
      events.push(args.operation + (promoted ? "-new" : "-old"));
      if (args.operation === "runnerclaim" && !promoted)
        return {
          data: {
            id: "diagnostic-job",
            kind: "diagnostic",
            capability: "diagnostic",
            lease: "private",
          },
        };
      return { data: null };
    },
    false,
    (win) => {
      const schedule = win.setTimeout.bind(win);
      win.setTimeout = (fn, ms, ...args) =>
        schedule(fn, ms === 1000 ? 20 : ms, ...args);
    },
  );
  try {
    await until(() => finish);
    due = true;
    dom.window.dispatchEvent(new dom.window.Event("focus"));
    await until(() => events.includes("due"));
    assert.deepEqual(events, ["runnerclaim-old", "due"]);
    finish();
    await until(() => events.includes("runnerclaim-new"));
    assert.deepEqual(events, [
      "runnerclaim-old",
      "due",
      "runnercomplete-old",
      "rotate",
      "runnerclaim-new",
    ]);
  } finally {
    dom.window.close();
  }
});

test("Runner keeps an accepted current key after a transient rotation failure and retries with backoff", async () => {
  let attempts = 0;
  const claims = [];
  let advance = 0;
  const dom = await runnerWindow(
    async (command, args) => {
      if (command === "runner_credential_load") return oldKey;
      if (command === "runner_ai_ready") return false;
      if (command === "runner_credential_renewal") {
        assert.equal(args.action, "rotate");
        if (++attempts === 1) throw new Error("offline");
        return promotedKey;
      }
      if (command !== "companion_request") return;
      if (args.operation === "runnerjobs")
        return args.token === oldKey.token
          ? renewalInventory("enabled", pairCode, true)
          : renewalInventory("enabled", followUpCode);
      claims.push(args.token);
      return { data: null };
    },
    false,
    (win) => {
      const schedule = win.setTimeout.bind(win);
      win.setTimeout = (fn, ms, ...args) =>
        schedule(fn, ms === 10000 ? 20 : ms, ...args);
      const now = win.Date.now.bind(win.Date);
      win.Date.now = () => now() + advance;
    },
  );
  try {
    await until(() => claims.length >= 2);
    assert.equal(attempts, 1);
    assert.ok(claims.every((value) => value === oldKey.token));
    assert.ok(dom.window.document.querySelector(".runner-expiration"));
    advance = 61_000;
    await until(() => claims.includes(promotedKey.token));
    assert.equal(attempts, 2);
    assert.equal(dom.window.document.querySelector(".runner-expiration"), null);
  } finally {
    dom.window.close();
  }
});

test("Runner retries a transient recovery failure without replaying work or discarding the saved key", async () => {
  let recoveries = 0;
  const claims = [];
  const dom = await runnerWindow(async (command, args) => {
    if (command === "runner_credential_load")
      return { ...oldKey, renewalPending: true };
    if (command === "runner_ai_ready") return false;
    if (command === "runner_credential_renewal") {
      assert.equal(args.action, "recover");
      if (++recoveries === 1) throw new Error("offline");
      return promotedKey;
    }
    if (command === "companion_request") {
      if (args.operation === "runnerjobs") {
        if (args.token === oldKey.token) throw "RUNNER_CREDENTIAL_REJECTED";
        return renewalInventory("enabled", followUpCode);
      }
      claims.push(args.token);
      return { data: null };
    }
  });
  try {
    await until(() =>
      dom.window.document
        .querySelector(".runner-panel")
        ?.textContent.includes("will retry"),
    );
    assert.deepEqual(claims, []);
    dom.window.dispatchEvent(new dom.window.Event("online"));
    await until(() => claims.length);
    assert.deepEqual(claims, [promotedKey.token]);
    assert.equal(recoveries, 2);
  } finally {
    dom.window.close();
  }
});

test("Runner stops when both the current key and staged successor have been rejected", async () => {
  const events = [];
  const dom = await runnerWindow(async (command, args) => {
    if (command === "runner_credential_load")
      return { ...oldKey, renewalPending: true };
    if (command === "runner_credential_renewal") {
      events.push(args.action);
      return null;
    }
    if (command === "companion_request") {
      events.push(args.operation);
      throw "RUNNER_CREDENTIAL_REJECTED";
    }
  });
  try {
    await until(() =>
      dom.window.document
        .querySelector(".runner-panel")
        ?.textContent.includes("rejected"),
    );
    dom.window.dispatchEvent(new dom.window.Event("online"));
    assert.deepEqual(events, ["runnerjobs", "recover"]);
    assert.equal(
      dom.window.document.querySelector(".runner-panel [type=password]").value,
      "",
    );
  } finally {
    dom.window.close();
  }
});

test("Runner restores only its own origin and retries inventory without replaying work", async () => {
  let online = false;
  let saved = { origin: runnerServer, token: "test-only" };
  let reads = 0;
  const mutations = [];
  let profileChecks = 0;
  const dom = await runnerWindow(async (command, args) => {
    if (command === "runner_credential_load") return saved;
    if (command === "runner_credential_clear") {
      assert.equal(args.origin, runnerServer);
      saved = null;
      return;
    }
    if (command === "companion_request" && args.operation === "runnerjobs") {
      reads++;
      assert.equal(args.origin, runnerServer);
      assert.equal(args.token, "test-only");
      if (!online) throw new Error("Network unavailable");
      return { data: [], sections: ["pages"] };
    }
    if (command === "runner_ai_ready") {
      profileChecks++;
      return true;
    }
    mutations.push(command);
  });
  try {
    const { document, Event } = dom.window;
    const panel = () => document.querySelector(".runner-panel");
    const links = () => document.querySelectorAll(".runner-sections a").length;
    await until(
      () => panel()?.textContent.includes("Reconnecting") && reads === 1,
    );
    assert.equal(links(), 0);
    online = true;
    dom.window.dispatchEvent(new Event("online"));
    dom.window.dispatchEvent(new Event("focus"));
    await until(() => links() === 1);
    assert.equal(reads, 2);
    assert.ok(panel().textContent.includes("Start Runner"));
    online = false;
    dom.window.dispatchEvent(new Event("focus"));
    await until(() => links() === 0);
    online = true;
    dom.window.dispatchEvent(new Event("online"));
    await until(() => links() === 1);
    document.querySelector(".runner-forget").click();
    await until(() => panel().querySelector("form") && !saved);
    assert.equal(links(), 0);
    assert.equal(panel().querySelector('[type="password"]').value, "");
    assert.ok(profileChecks > 0);
    assert.deepEqual(mutations, []);
  } finally {
    dom.window.close();
  }
});

test("Runner saving is opt-in, starts after verification and never carries keys to another origin", async () => {
  const events = [];
  const dom = await runnerWindow(async (command, args) => {
    if (command === "runner_credential_load") return null;
    if (command === "companion_request") {
      events.push(args.operation);
      return { data: [], sections: ["my-day"] };
    }
    if (command === "runner_credential_save") {
      events.push("save " + args.origin);
      assert.equal(args.token, "test-only");
    }
  });
  try {
    const panel = () => dom.window.document.querySelector(".runner-panel");
    const field = (type) => panel().querySelector('input[type="' + type + '"]');
    const submit = () => panel().querySelector('[type="submit"]');
    await until(() => panel() && !field("url").disabled);
    assert.equal(field("checkbox").checked, false);
    changeRunnerField(field("url"), runnerServer);
    changeRunnerField(field("password"), "test-only");
    await until(() => !submit().disabled);
    submit().click();
    await until(() => panel().querySelector(".runner-connection-summary"));
    assert.deepEqual(events, ["runnerjobs"]);
    panel().querySelector(".runner-change").click();
    await until(() => field("checkbox"));
    field("checkbox").click();
    await until(() => field("checkbox").checked);
    submit().click();
    await until(() => panel().querySelector(".runner-forget"));
    assert.deepEqual(events, [
      "runnerjobs",
      "runnerjobs",
      "save " + runnerServer,
    ]);
    panel().querySelector(".runner-connection-summary .runner-change").click();
    await until(() => field("url"));
    changeRunnerField(field("url"), "https://elsewhere.example");
    await until(() => !field("password").value);
    assert.equal(field("checkbox").checked, false);
    assert.ok(submit().disabled);
    assert.equal(panel().querySelector(".runner-forget"), null);
  } finally {
    dom.window.close();
  }
});

test("Runner rejects a mismatched keychain origin and stops polling rejected credentials", async () => {
  const lookups = [];
  let reads = 0;
  const dom = await runnerWindow(async (command, args) => {
    if (command === "runner_credential_load") {
      lookups.push(args.origin);
      return { origin: runnerServer, token: "test-only" };
    }
    if (command === "companion_request") {
      reads++;
      throw "RUNNER_CREDENTIAL_REJECTED";
    }
  });
  try {
    const panel = () => dom.window.document.querySelector(".runner-panel");
    await until(() => panel()?.textContent.includes("rejected"));
    assert.equal(panel().querySelector('[type="password"]').value, "");
    assert.match(
      panel().querySelector(".runner-health").textContent,
      /Key expired or rejected/,
    );
    assert.equal(
      panel().querySelector(".runner-health").textContent.includes("test-only"),
      false,
    );
    changeRunnerField(
      panel().querySelector('[type="url"]'),
      "https://elsewhere.example",
    );
    await until(() => !panel().querySelector(".runner-forget"));
    panel().querySelector(".runner-restore").click();
    await until(() =>
      panel().querySelector('[role="alert"]')?.textContent.includes("keychain"),
    );
    dom.window.dispatchEvent(new dom.window.Event("focus"));
    assert.deepEqual(lookups, [null, "https://elsewhere.example"]);
    assert.equal(reads, 1);
  } finally {
    dom.window.close();
  }
});

test("Runner resumes only after a successful inventory and warns about expiry", async () => {
  let online = false;
  let reads = 0;
  let claims = 0;
  let saved;
  const dom = await runnerWindow(async (command, args) => {
    if (command === "runner_credential_load")
      return { origin: runnerServer, token: "sample", resume: true };
    if (command === "runner_credential_save") {
      saved = args;
      return;
    }
    if (command === "companion_request" && args.operation === "runnerjobs") {
      reads++;
      if (!online) throw new Error("offline");
      return {
        data: [],
        sections: ["bookings"],
        credentialExpiresAt: new Date(Date.now() + 3600000).toISOString(),
      };
    }
    if (command === "companion_request" && args.operation === "runnerclaim") {
      claims++;
      return { data: null };
    }
    if (command === "runner_ai_ready") return false;
  });
  try {
    const panel = () => dom.window.document.querySelector(".runner-panel");
    await until(
      () => reads === 1 && panel()?.textContent.includes("Reconnecting"),
    );
    assert.equal(claims, 0);
    online = true;
    dom.window.dispatchEvent(new dom.window.Event("online"));
    await until(() => panel().querySelector(".runner-expiration"));
    assert.match(
      panel().querySelector(".runner-health").textContent,
      /Connection recovered/,
    );
    const checkbox = panel().querySelector(".runner-option input");
    assert.equal(checkbox.checked, true);
    checkbox.click();
    await until(() => saved?.resume === false);
    assert.equal(saved.origin, runnerServer);
    assert.equal(saved.token, "sample");
  } finally {
    dom.window.close();
  }
});

test("Runner processes on an opted-in cold launch and keeps older keys manual", async () => {
  for (const resume of [undefined, true]) {
    let claims = 0;
    const dom = await runnerWindow(async (command, args) => {
      if (command === "runner_credential_load")
        return { origin: runnerServer, token: "sample", resume };
      if (command === "runner_ai_ready") return false;
      if (command === "companion_request") {
        if (args.operation === "runnerclaim") {
          claims++;
          return { data: null };
        }
        return {
          data: [],
          sections: [],
          credentialExpiresAt: new Date(
            Date.now() + 10 * 86400000,
          ).toISOString(),
        };
      }
    });
    try {
      const panel = () => dom.window.document.querySelector(".runner-panel");
      await until(
        () =>
          panel()?.querySelector(".runner-option") &&
          (resume
            ? claims === 1
            : panel().textContent.includes("Start Runner")),
      );
      assert.equal(claims, resume ? 1 : 0);
      assert.equal(panel().querySelector(".runner-expiration"), null);
    } finally {
      dom.window.close();
    }
  }
});

test("macOS login is independent of key storage and recovery is limited to eligible diagnostics", async () => {
  const flags = [];
  const requests = [];
  const id = "03f0035d-2252-42aa-b04b-699318032904";
  const dom = await runnerWindow(async (command, args) => {
    if (command === "runner_login") {
      flags.push(args.enabled);
      return args.enabled ?? false;
    }
    if (command === "runner_credential_load")
      return { origin: runnerServer, token: "sample" };
    if (command === "companion_request") {
      if (args.operation === "runnercreate") {
        requests.push(args.body);
        return { data: null };
      }
      return {
        sections: [],
        data: ["diagnostic", "savia.ai.chat", "diagnostic"].map(
          (kind, index) => ({
            id: index ? String(index) : id,
            kind,
            state: "interrupted",
            createdAt: "2026-06-01T00:00:00Z",
            canResume: index !== 2,
            result: null,
          }),
        ),
      };
    }
  }, true);
  try {
    const panel = () => dom.window.document.querySelector(".runner-panel");
    await until(
      () => panel()?.querySelectorAll(".runner-option input").length === 2,
    );
    const [resume, login] = panel().querySelectorAll(".runner-option input");
    assert.equal(login.checked, false);
    login.click();
    await until(() => login.checked && !login.disabled);
    assert.equal(resume.checked, false);
    assert.deepEqual(flags, [null, true]);
    const buttons = panel().querySelectorAll(".runner-jobs li button");
    assert.equal(buttons.length, 1);
    buttons[0].click();
    await until(() => requests.length === 1);
    assert.deepEqual(JSON.parse(JSON.stringify(requests)), [
      { kind: "diagnostic", input: { resumeId: id } },
    ]);
  } finally {
    dom.window.close();
  }
});

test("a stalled keychain read releases the form and late credentials are ignored", async () => {
  let timeout, complete;
  const requests = [];
  const dom = await runnerWindow(
    async (command, args) => {
      if (command === "runner_credential_load")
        return new Promise((resolve) => {
          complete = resolve;
        });
      if (command === "companion_request") {
        requests.push(args.operation);
        return { data: [], sections: [] };
      }
    },
    false,
    (win) => {
      const original = win.setTimeout.bind(win);
      win.setTimeout = (callback, ms, ...args) => {
        if (ms === 30000) {
          timeout = callback;
          return 0;
        }
        return original(callback, ms, ...args);
      };
    },
  );
  try {
    const panel = () => dom.window.document.querySelector(".runner-panel");
    await until(() => timeout && complete);
    timeout();
    await until(() => panel().querySelector('[type="url"]:enabled'));
    changeRunnerField(
      panel().querySelector('[type="url"]'),
      "https://manual.example",
    );
    complete({ origin: runnerServer, token: "ignored", resume: true });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(
      panel().querySelector('[type="url"]').value,
      "https://manual.example",
    );
    assert.deepEqual(requests, []);
  } finally {
    dom.window.close();
  }
});

function selectRunnerModel(document, name, value) {
  const field = document.getElementById("model-" + name);
  assert.equal(field.matches(":disabled"), false);
  field.value = value;
  field.dispatchEvent(
    new document.defaultView.Event("change", { bubbles: true }),
  );
}

test("Runner binds models to the verified key and never switches an active task", async () => {
  const saves = [];
  const requests = [];
  const delivered = [];
  let finish;
  let refuseSave = false;
  const dom = await runnerWindow(
    async (command, args) => {
      if (command === "runner_credential_load")
        return {
          origin: runnerServer,
          token: "synthetic-key",
          resume: true,
          models: { agent: "gpt-6-luna", transcription: "gemini-4-argon" },
        };
      if (command === "runner_credential_save") {
        saves.push(args);
        if (refuseSave) throw new Error("private keychain error");
        return;
      }
      if (command === "runner_ai_ready") return true;
      if (command === "runner_ai_generate") {
        requests.push(args);
        if (requests.length === 1)
          await new Promise((resolve) => {
            finish = resolve;
          });
        return {
          model: args.model,
          choices: [
            {
              message: {
                content: "private result",
                tool_calls: [
                  {
                    function: {
                      name: "private function",
                      arguments: "private arguments",
                    },
                  },
                ],
              },
            },
          ],
        };
      }
      if (command === "companion_request") {
        if (args.operation === "runnerjobs")
          return { data: [], sections: ["pages"] };
        if (args.operation === "runnercomplete") {
          delivered.push(args.body);
          return { data: null };
        }
        if (args.operation === "runnerclaim") {
          assert.ok(args.body.capabilities.includes("savia-ai"));
          return {
            data:
              requests.length >= 2
                ? null
                : {
                    id: "private-job-" + (requests.length + 1),
                    kind: "savia.ai.chat",
                    capability: "savia-ai",
                    lease: "private-lease",
                    input: {
                      model: "muse-ember-1.1",
                      messages: [{ role: "user", content: "private prompt" }],
                    },
                  },
          };
        }
      }
      throw new Error("Unexpected invocation");
    },
    false,
    (win) => {
      const delay = win.setTimeout.bind(win);
      win.setTimeout = (fn, ms, ...args) =>
        delay(fn, ms === 1000 ? 25 : ms, ...args);
    },
  );
  try {
    const { document } = dom.window;
    const panel = () => document.querySelector(".runner-panel");
    await until(() => finish && panel().querySelector(".job-steps"));
    assert.equal(saves.length, 0);
    assert.equal(requests[0].model, "gpt-6-luna");
    assert.equal(requests[0].request.model, "muse-ember-1.1");
    assert.equal(
      document.getElementById("model-transcription").value,
      "gemini-4-argon",
    );
    assert.ok(panel().querySelector(".job-item details").open);
    assert.match(
      panel().querySelector(".agent-status").textContent,
      /GPT-6 Luna/,
    );
    selectRunnerModel(document, "agent", "gpt-5.6-luna");
    await until(
      () =>
        document.getElementById("model-agent").value === "gpt-5.6-luna" &&
        saves.length === 1,
    );
    assert.deepEqual(JSON.parse(JSON.stringify(saves[0])), {
      origin: runnerServer,
      token: "synthetic-key",
      resume: true,
      models: { agent: "gpt-5.6-luna", transcription: "gemini-4-argon" },
    });
    assert.match(
      panel().querySelector(".agent-status").textContent,
      /GPT-6 Luna/,
    );
    finish();
    await until(
      () =>
        delivered.length === 2 &&
        panel().querySelectorAll(".job-item.is-succeeded").length === 2,
    );
    assert.equal(requests[1].model, "gpt-5.6-luna");
    const tasks = [...panel().querySelectorAll(".job-item")];
    assert.match(tasks[0].textContent, /GPT-5.6 Luna/);
    assert.match(tasks[1].textContent, /GPT-6 Luna/);
    assert.match(tasks[0].textContent, /Requested a tool from Savia/);
    assert.match(tasks[0].textContent, /Savia received the result/);
    dom.window.dispatchEvent(new dom.window.Event("focus"));
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(panel().querySelectorAll(".job-item").length, 2);
    refuseSave = true;
    selectRunnerModel(document, "transcription", "muse-ember-1.1");
    await until(() => panel().textContent.includes("previous models"));
    assert.equal(
      document.getElementById("model-transcription").value,
      "gemini-4-argon",
    );
    assert.doesNotMatch(panel().textContent, /private|synthetic-key/);
    panel().querySelector(".runner-actions button").click();
    await until(
      () =>
        !panel().querySelector(".runner-connection-summary button").disabled,
    );
    panel().querySelector(".runner-connection-summary button").click();
    await until(() => panel().querySelector('[type="url"]'));
    changeRunnerField(
      panel().querySelector('[type="url"]'),
      "https://different.example",
    );
    await until(
      () => document.getElementById("model-agent").value === "muse-ember-1.1",
    );
    assert.equal(panel().querySelector('[type="password"]').value, "");
    assert.equal(panel().querySelector(".job-item"), null);
    assert.equal(
      document.getElementById("model-transcription").value,
      "muse-ember-1.1",
    );
  } finally {
    dom.window.close();
  }
});

test("a stopped Runner finishes its leased task and announces the receipt without another claim", async () => {
  let finish;
  let claims = 0;
  let completions = 0;
  const dom = await runnerWindow(async (command, args) => {
    if (command === "runner_credential_load")
      return { origin: runnerServer, token: "sample", resume: true };
    if (command === "runner_ai_ready") return true;
    if (command === "runner_metadata") {
      await new Promise((resolve) => {
        finish = resolve;
      });
      return { platform: "macos", arch: "aarch64", version: "0.1.0" };
    }
    if (command === "companion_request") {
      if (args.operation === "runnerjobs")
        return { data: [], sections: ["companion-recordings"] };
      if (args.operation === "runnerclaim") {
        claims++;
        return {
          data: {
            id: "diagnostic-job",
            kind: "diagnostic",
            capability: "diagnostic",
            lease: "private",
          },
        };
      }
      if (args.operation === "runnercomplete") {
        completions++;
        return { data: null };
      }
    }
  });
  try {
    const { document } = dom.window;
    await until(
      () => finish && document.querySelector(".companion-views .tab-signal"),
    );
    document.querySelector(".companion-views button:last-child").click();
    const action = () => document.querySelector(".runner-actions button");
    await until(() => document.querySelector(".runner-panel").hidden === false);
    action().click();
    await until(
      () => action().disabled && action().textContent.includes("Stopping"),
    );
    assert.ok(document.querySelector(".job-item.is-running"));
    finish();
    await until(
      () =>
        document.querySelector(".job-item.is-succeeded") &&
        action().textContent.includes("Start Runner") &&
        !document.querySelector(".companion-views .tab-signal"),
    );
    assert.equal(claims, 1);
    assert.equal(completions, 1);
    assert.equal(
      document.querySelector(".job-meta").textContent.includes("Muse"),
      false,
    );
  } finally {
    dom.window.close();
  }
});

test("manual selection stays in memory and the key link never carries credentials", async () => {
  const links = [];
  const claims = [];
  const saves = [];
  const dom = await runnerWindow(async (command, args) => {
    if (command === "runner_credential_load") return null;
    if (command === "runner_credential_save") saves.push(args);
    if (command === "open_savia") links.push(args);
    if (command === "runner_ai_ready") return false;
    if (command === "companion_request") {
      if (args.operation === "runnerjobs") return { data: [], sections: [] };
      if (args.operation === "runnerclaim") {
        claims.push(args.body.capabilities);
        return { data: null };
      }
    }
  });
  try {
    const { document } = dom.window;
    const panel = () => document.querySelector(".runner-panel");
    await until(() => panel()?.querySelector('[type="url"]:enabled'));
    changeRunnerField(
      panel().querySelector('[type="url"]'),
      "http://localhost:8787",
    );
    changeRunnerField(panel().querySelector('[type="password"]'), "sample-key");
    selectRunnerModel(document, "agent", "gpt-6-luna");
    await until(
      () => document.getElementById("model-agent").value === "gpt-6-luna",
    );
    panel().querySelector(".runner-get-key").click();
    await until(() => links.length === 1);
    assert.deepEqual(JSON.parse(JSON.stringify(links)), [
      { origin: "http://localhost:5173", section: "my-integrations" },
    ]);
    panel().querySelector('[type="submit"]').click();
    await until(() => panel().textContent.includes("Connect OpenCode Go"));
    assert.equal(claims.length, 0);
    assert.equal(document.getElementById("model-agent").value, "gpt-6-luna");
    panel().querySelector(".runner-actions button").click();
    await until(() => claims.length === 1);
    assert.deepEqual(Array.from(claims[0]), ["diagnostic"]);
    assert.deepEqual(saves, []);
  } finally {
    dom.window.close();
  }
});

test("an unsupported saved model never starts an automatic job on a fallback model", async () => {
  const requests = [];
  const dom = await runnerWindow(async (command, args) => {
    if (command === "runner_credential_load")
      return {
        origin: runnerServer,
        token: "sample-key",
        resume: true,
        models: { agent: "other", transcription: "gemini-4-argon" },
      };
    if (command === "companion_request") requests.push(args.operation);
  });
  try {
    const panel = dom.window.document.querySelector.bind(dom.window.document);
    await until(
      () =>
        panel(".runner-panel [role=alert]") &&
        panel('.runner-panel input[type="password"]:enabled'),
    );
    assert.equal(panel('.runner-panel input[type="password"]').value, "");
    assert.deepEqual(requests, []);
  } finally {
    dom.window.close();
  }
});

test("Companion rechecks a configured profile on return and clears a temporary connection without keychain writes", async () => {
  let ready = false;
  const writes = [];
  const dom = await runnerWindow(async (command, args) => {
    if (command === "runner_credential_load") return null;
    if (command === "runner_ai_ready") return ready;
    if (
      command === "runner_credential_save" ||
      command === "runner_credential_clear"
    )
      writes.push(command);
    if (command === "companion_request" && args.operation === "runnerjobs")
      return { data: [], sections: [] };
  });
  try {
    const { document, Event } = dom.window;
    const panel = () => document.querySelector(".runner-panel");
    await until(() => panel()?.querySelector('[type="password"]:enabled'));
    changeRunnerField(panel().querySelector('[type="password"]'), "sample-key");
    await until(() => panel().querySelector('[type="submit"]:enabled'));
    panel().querySelector('[type="submit"]').click();
    await until(() => panel().querySelector(".runner-warning"));
    ready = true;
    dom.window.dispatchEvent(new Event("focus"));
    await until(() => !panel().querySelector(".runner-warning"));
    selectRunnerModel(document, "agent", "gpt-6-luna");
    await until(
      () => document.getElementById("model-agent").value === "gpt-6-luna",
    );
    panel().querySelector(".runner-options summary").click();
    panel().querySelector(".runner-disconnect").click();
    await until(() => panel().querySelector('[type="password"]:enabled'));
    assert.equal(panel().querySelector('[type="password"]').value, "");
    assert.equal(
      document.getElementById("model-agent").value,
      "muse-ember-1.1",
    );
    assert.deepEqual(writes, []);
  } finally {
    dom.window.close();
  }
});

test("recording controls precede the pending permission notice and a long meeting library", async () => {
  const mutations = [];
  const dom = await renderProduction(
    async (command) => {
      if (command === "capture_status")
        return {
          ...empty,
          state: "recording",
          sessionId: meetingId,
          activeSources: ["microphone"],
          elapsedSeconds: 24,
        };
      if (command === "meeting_list")
        return Array.from({ length: 8 }, (_, i) =>
          localMeeting("meeting-" + i, "Meeting " + i, 10000 + i),
        );
      if (command === "credential_load") return null;
      mutations.push(command);
    },
    { uploadPermission: false },
  );
  try {
    const { document, Node } = dom.window;
    await until(
      () =>
        document.querySelectorAll(".meeting-row").length === 8 &&
        document.querySelector(".capture-dock .primary-action") &&
        document.querySelector(".permission-disclaimer"),
    );
    const stop = document.querySelector(".capture-dock .primary-action");
    for (const selector of [".meeting-library", ".permission-disclaimer"])
      assert.ok(
        stop.compareDocumentPosition(document.querySelector(selector)) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      );
    assert.deepEqual(mutations, []);
  } finally {
    dom.window.close();
  }
});

const goChatModels = JSON.parse(
  readFileSync(
    path.join(root, "src-tauri/src/chat_catalog/go-models.json"),
    "utf8",
  ),
);
function providerFixtures(ready = true) {
  return ["opencode-go", "openai", "anthropic", "openrouter", "compatible"].map(
    (kind) => ({
      kind,
      id: kind,
      connected: kind === "opencode-go" && ready,
      remembered: false,
      locked: false,
      live: kind === "opencode-go",
      endpoint: null,
      models: kind === "opencode-go" ? goChatModels : [],
    }),
  );
}

async function chatWindow({
  generate,
  ready = true,
  snapshot = null,
  onCommand,
  runner = null,
  providers = providerFixtures(ready),
  listProviders,
  prepareChatWindow,
} = {}) {
  const calls = [];
  const copied = [];
  let revision = snapshot ? "stored" : null;
  const dom = await runnerWindow(
    async (command, args = {}) => {
      calls.push({ command, args });
      if (command === "runner_credential_load") return runner;
      if (command === "runner_ai_ready") return ready;
      if (command === "chat_provider_list")
        return listProviders ? listProviders() : providers;
      if (command === "chat_history_load") return { revision, data: snapshot };
      if (command === "chat_history_save") {
        assert.equal(args.expectedRevision, revision);
        snapshot = JSON.parse(JSON.stringify(args.data));
        revision = crypto.randomUUID();
        return revision;
      }
      if (command === "chat_history_clear") {
        assert.equal(args.expectedRevision, revision);
        revision = snapshot = null;
        return;
      }
      if (command === "chat_generate") {
        return generate
          ? generate(args)
          : { text: "Answer by " + args.model, finishReason: "stop" };
      }
      if (command === "companion_request" && args.operation === "runnerjobs")
        return { data: [], sections: ["pages"] };
      if (command === "runner_login") return false;
      if (onCommand) return onCommand(command, args);
      throw new Error("Unexpected command " + command);
    },
    false,
    (view) => {
      prepareChatWindow?.(view);
      let counter = 0;
      view.__TAURI_INTERNALS__.transformCallback = () => ++counter;
      view.__TAURI_INTERNALS__.unregisterCallback = () => {};
      Object.defineProperty(view.navigator, "clipboard", {
        value: {
          writeText: async (value) => {
            copied.push(value);
          },
        },
      });
    },
  );
  const { document, Event, KeyboardEvent } = dom.window;
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const find = (selector) => document.querySelector(selector);
  const button = (label) =>
    all(".chat-panel button").find(
      (el) =>
        el.getAttribute("aria-label") === label ||
        el.textContent.trim() === label,
    );
  const field = (el, value) => {
    const proto = Object.getPrototypeOf(el);
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(
      new Event(el.tagName === "SELECT" ? "change" : "input", {
        bubbles: true,
      }),
    );
  };
  const send = async (text) => {
    const editor = find(".chat-composer textarea");
    field(editor, text);
    await until(() => !find(".chat-send").disabled);
    editor.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
  };
  await until(() => find(".chat-tab"));
  find(".chat-tab").click();
  await until(
    () =>
      find(".chat-composer textarea") &&
      calls.some((c) => c.command === "runner_ai_ready"),
  );
  return {
    dom,
    document,
    find,
    all,
    button,
    field,
    send,
    calls,
    copied,
    snapshot: () => snapshot,
    requests: () =>
      calls.filter((c) => c.command === "chat_generate").map((c) => c.args),
  };
}

test("Chat streams in the background, renders safe Markdown, and uses only the selected local model and branch", async () => {
  let complete;
  const app = await chatWindow({
    generate: ({ onDelta }) => {
      onDelta.onmessage("A partial reply");
      return new Promise((resolve) => {
        complete = resolve;
      });
    },
  });
  try {
    const { find, all, button, send, requests } = app;
    assert.equal(find(".chat-model").textContent, "Muse Ember 1.1");
    find(".chat-model").click();
    await until(() => button("GPT-6 Luna"));
    button("GPT-6 Luna").click();
    await until(() => find(".chat-model").textContent === "GPT-6 Luna");
    await send("Find the next step");
    await until(() => find(".chat-live")?.textContent === "A partial reply");
    assert.equal(requests().length, 1);
    assert.equal(requests()[0].model, "gpt-6-luna");
    assert.deepEqual(JSON.parse(JSON.stringify(requests()[0].request)), {
      messages: [{ role: "user", content: "Find the next step" }],
    });
    assert.ok(!Object.hasOwn(requests()[0], "token"));
    assert.ok(!app.calls.some((c) => c.command === "chat_history_save"));
    find(".companion-views button:last-child").click();
    await until(
      () => find(".chat-panel").hidden && find(".chat-tab .tab-signal"),
    );
    const response = [
      "A **summary** with [guide](https://example.org/guide) and ![pixel](https://example.org/p.png).",
      "~~~ts\nconst value = 42;\n~~~",
      "| A | B |\n| - | - |\n| 1 | 2 |",
      "<script>window.BAD = true;</script>",
      "[unsafe](javascript:alert(1))",
    ].join("\n\n");
    complete({
      text: response,
      finishReason: "stop",
      usage: { promptTokens: 4, completionTokens: 11 },
    });
    await until(
      () => find(".chat-prose table") && !find(".chat-tab .tab-signal"),
    );
    find(".chat-tab").click();
    await until(() => !find(".chat-panel").hidden);
    assert.equal(find(".chat-prose strong").textContent, "summary");
    assert.equal(
      find(".chat-prose img, .chat-prose script, .chat-prose a"),
      null,
    );
    assert.equal(all(".chat-link").length, 1);
    assert.match(find(".chat-usage").textContent, /11/);
    button("Copy code").click();
    await until(() => app.copied.length === 1);
    assert.equal(app.copied[0], "const value = 42;");
    button("Copy link").click();
    await until(() => app.copied.length === 2);
    assert.equal(app.copied[1], "https://example.org/guide");
    assert.equal(find("#model-agent").value, "muse-ember-1.1");
    await send("Follow up");
    await until(() => requests().length === 2);
    assert.equal(requests()[1].sessionId, requests()[0].sessionId);
    assert.notEqual(requests()[1].requestId, requests()[0].requestId);
    assert.equal(requests()[1].request.messages[1].content, response);
    complete({ text: "Done", finishReason: "stop" });
    await until(() => all(".chat-prose").length === 2);
  } finally {
    app.dom.window.close();
  }
});

test("Chat fails closed without a provider and Enter respects composition and Shift", async () => {
  const app = await chatWindow({ ready: false });
  try {
    const { find, field, dom } = app;
    await until(() => find(".chat-access"));
    const editor = find(".chat-composer textarea");
    field(editor, "keep my text");
    for (const extra of [{ shiftKey: true }, { isComposing: true }, {}])
      editor.dispatchEvent(
        new dom.window.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          ...extra,
        }),
      );
    assert.equal(editor.value, "keep my text");
    assert.equal(find(".chat-send").disabled, true);
    assert.equal(app.requests().length, 0);
    assert.ok(!app.calls.some((c) => c.command === "companion_request"));
  } finally {
    app.dom.window.close();
  }
});

test("Chat cancels the exact active request, preserves partial text and never retries on its own", async () => {
  let fail;
  let count = 0;
  const app = await chatWindow({
    generate: async ({ onDelta }) => {
      if (count++) return { text: "complete", finishReason: "stop" };
      onDelta.onmessage("still here");
      return new Promise((_, reject) => {
        fail = reject;
      });
    },
    onCommand: (command) => {
      if (command === "chat_cancel") {
        fail("CHAT_CANCELLED");
        return true;
      }
      throw new Error("Unexpected native operation");
    },
  });
  try {
    await app.send("slow question");
    await until(() => app.find(".chat-live"));
    app.button("Stop generating").click();
    await until(() =>
      app.find(".chat-reply")?.textContent.includes("Reply stopped"),
    );
    assert.equal(app.find(".chat-prose").textContent, "still here");
    assert.equal(app.requests().length, 1);
    assert.equal(
      app.calls.find((c) => c.command === "chat_cancel").args.requestId,
      app.requests()[0].requestId,
    );
    app.button("Regenerate with Muse Ember 1.1").click();
    await until(() => app.find(".chat-prose")?.textContent === "complete");
    assert.equal(app.requests()[1].request.messages.length, 1);
    app.button("Previous version").click();
    await until(() => app.find(".chat-prose")?.textContent === "still here");
    app.button("Next version").click();
    await until(() => app.find(".chat-prose")?.textContent === "complete");
  } finally {
    app.dom.window.close();
  }
});

test("Chat compares two explicit models once and follows the chosen answer on subsequent turns", async () => {
  const app = await chatWindow();
  try {
    const { button, find, all, requests, send } = app;
    find(".chat-model").click();
    await until(() => button("Compare models"));
    button("Compare models").click();
    await until(() =>
      find(".chat-form-copy")?.textContent.includes("two requests"),
    );
    button("GPT-5.6 Luna").click();
    await until(() => button("Send to two models"));
    assert.equal(requests().length, 0);
    await send("Compare");
    await until(
      () => all(".chat-reply-set.is-comparing .chat-prose").length === 2,
    );
    assert.deepEqual(
      requests().map((r) => r.model),
      ["muse-ember-1.1", "gpt-5.6-luna"],
    );
    assert.deepEqual(
      requests()[0].request.messages,
      requests()[1].request.messages,
    );
    all(".chat-reply .chat-quiet").at(-1).click();
    await until(() => !find(".chat-reply-set.is-comparing"));
    assert.equal(find(".chat-prose").textContent, "Answer by gpt-5.6-luna");
    assert.ok(button("Send message"));
    await send("continue");
    await until(() => requests().length === 3);
    assert.equal(requests()[2].request.messages.length, 3);
    assert.equal(
      requests()[2].request.messages[1].content,
      "Answer by gpt-5.6-luna",
    );
    assert.equal(requests()[2].model, "muse-ember-1.1");
  } finally {
    app.dom.window.close();
  }
});

test("Chat retains the original branch and the unsent draft when editing and resending", async () => {
  const app = await chatWindow();
  try {
    const { button, find, all, field, requests, send } = app;
    await send("first");
    await until(() => find(".chat-prose"));
    await send("second");
    await until(() => all(".chat-prose").length === 2);
    field(find(".chat-composer textarea"), "not sent");
    button("Edit message").click();
    await until(() => find(".chat-composer textarea").value === "first");
    await send("revised first");
    await until(
      () => requests().length === 3 && all(".chat-prose").length === 1,
    );
    assert.equal(requests()[2].request.messages.length, 1);
    assert.equal(requests()[2].request.messages[0].content, "revised first");
    assert.equal(find(".chat-composer textarea").value, "not sent");
    button("Previous version").click();
    await until(() => all(".chat-prose").length === 2);
    assert.equal(find(".chat-question .chat-plain").textContent, "first");
    assert.equal(all(".chat-question .chat-plain")[1].textContent, "second");
    assert.equal(requests().length, 3);
  } finally {
    app.dom.window.close();
  }
});

test("Chat saves a named default preset with explicit generation settings, preserving the Runner defaults", async () => {
  const app = await chatWindow();
  try {
    const { button, find, all, field, requests, send } = app;
    button("Model settings").click();
    await until(() => find(".chat-form textarea"));
    const inDialog = (s) => find("dialog " + s);
    field(inDialog("select"), "gpt-5.6-luna");
    field(inDialog("textarea"), "Explain briefly.");
    field(all("dialog select")[1], "high");
    field(inDialog('[name="topP"]'), "0.8");
    field(inDialog('[name="temperature"]'), "0");
    field(inDialog('[name="maxTokens"]'), "987");
    field(inDialog('[name="contextTurns"]'), "0");
    field(inDialog('[name="stop"]'), "done\nend");
    inDialog('[type="checkbox"]').click();
    await until(() => inDialog('[type="text"]'));
    field(inDialog('[type="text"]'), "Briefing");
    all('dialog [type="checkbox"]')[1].click();
    inDialog('[type="submit"]').click();
    await until(() => !find("dialog"));
    assert.equal(find(".chat-model").textContent, "GPT-5.6 Luna");
    await send("q1");
    await until(() => find(".chat-prose"));
    assert.deepEqual(JSON.parse(JSON.stringify(requests()[0].request)), {
      messages: [
        { role: "system", content: "Explain briefly." },
        { role: "user", content: "q1" },
      ],
      temperature: 0,
      top_p: 0.8,
      max_tokens: 987,
      reasoning_effort: "high",
      stop: ["done", "end"],
    });
    assert.equal(find("#model-agent").value, "muse-ember-1.1");
    find(".chat-bar .chat-new").click();
    await until(() => find(".chat-welcome"));
    assert.equal(find(".chat-model").textContent, "GPT-5.6 Luna");
    await send("q2");
    await until(() => requests().length === 2);
    assert.notEqual(requests()[1].sessionId, requests()[0].sessionId);
    assert.equal(requests()[1].request.messages[0].content, "Explain briefly.");
    assert.equal(app.snapshot(), null);
  } finally {
    app.dom.window.close();
  }
});

test("Chat keeps history opt-in, excludes temporary threads, restores and safely clears local snapshots", async () => {
  const app = await chatWindow();
  let stored;
  try {
    const { find, send, button } = app;
    await send("Remember this thread");
    await until(() => find(".chat-prose"));
    assert.equal(app.snapshot(), null);
    find(".chat-foot button:last-child").click();
    await until(() => find("dialog .chat-primary"));
    find("dialog .chat-primary").click();
    await until(() => app.snapshot()?.threads.length === 1);
    assert.equal(app.snapshot().threads[0].messages.length, 2);
    const savedCount = app.calls.filter(
      (c) => c.command === "chat_history_save",
    ).length;
    find(".chat-bar button:last-child").click();
    await until(() => find("dialog .chat-menu-action"));
    find("dialog").querySelectorAll(".chat-menu-action")[4].click();
    await until(() =>
      find(".chat-welcome p")?.textContent.includes("discarded"),
    );
    await send("Never save this phrase");
    await until(() => find(".chat-prose"));
    assert.equal(app.snapshot().threads.length, 1);
    for (const call of app.calls.filter(
      (c) => c.command === "chat_history_save",
    ))
      assert.ok(!JSON.stringify(call).includes("Never save this phrase"));
    assert.equal(
      app.calls.filter((c) => c.command === "chat_history_save").length,
      savedCount,
    );
    stored = app.snapshot();
    assert.ok(button("Chat history"));
  } finally {
    app.dom.window.close();
  }

  const again = await chatWindow({ snapshot: stored });
  try {
    const { find, field, calls } = again;
    assert.equal(
      calls.filter((c) => c.command === "chat_history_save").length,
      0,
    );
    find(".chat-history-toggle").click();
    await until(() => find("dialog .chat-thread-title"));
    field(find("dialog input[type=search]"), "REMEMBER");
    find("dialog .chat-thread-title").click();
    await until(() => find(".chat-prose"));
    assert.equal(
      find(".chat-question .chat-plain").textContent,
      "Remember this thread",
    );
    assert.equal(again.requests().length, 0);
    find(".chat-foot button:last-child").click();
    await until(() => find("dialog button.danger"));
    find("dialog button.danger").click();
    await until(() => find("dialog .chat-primary.danger"));
    assert.ok(again.snapshot());
    find("dialog .chat-primary.danger").click();
    await until(() => !again.snapshot());
    assert.equal(
      calls.filter((c) => c.command === "chat_history_clear").length,
      1,
    );
    assert.ok(find(".chat-prose"));
  } finally {
    again.dom.window.close();
  }
});

test("Chat tolerates missing recording rights, uses restored preferences and never sends its chat to Savia", async () => {
  const app = await chatWindow({
    runner: {
      origin: runnerServer,
      token: "savia-test-only",
      resume: false,
      models: { agent: "gpt-6-luna", transcription: "gemini-4-argon" },
    },
  });
  try {
    const { find, send, requests, all } = app;
    await until(() => all(".companion-views button").length === 2);
    assert.equal(find(".chat-panel").hidden, false);
    assert.equal(find(".chat-model").textContent, "GPT-6 Luna");
    await send("not part of Savia jobs");
    await until(() => find(".chat-prose"));
    assert.equal(requests()[0].model, "gpt-6-luna");
    assert.ok(!JSON.stringify(requests()).includes("savia-test-only"));
    for (const c of app.calls.filter(
      (c) => c.command === "companion_request",
    )) {
      assert.equal(c.args.operation, "runnerjobs");
      assert.ok(!JSON.stringify(c.args).includes("not part of Savia jobs"));
    }
  } finally {
    app.dom.window.close();
  }
});

test("Chat maps a failed reply to localized recovery and does not copy provider diagnostics into the UI", async () => {
  let next = 0;
  const app = await chatWindow({
    generate: () => {
      if (next++ === 0)
        throw new Error("sensitive diagnostic must stay private");
      return { text: "Try two", finishReason: "stop" };
    },
  });
  try {
    await app.send("retry this exact question");
    await until(() => app.find(".chat-reply .chat-error"));
    assert.ok(!app.document.body.textContent.includes("sensitive diagnostic"));
    app.find(".chat-reply .chat-quiet").click();
    await until(() => app.find(".chat-prose")?.textContent === "Try two");
    assert.equal(app.requests().length, 2);
    assert.deepEqual(app.requests()[0].request, app.requests()[1].request);
  } finally {
    app.dom.window.close();
  }
});

test("Chat can switch threads while streaming and routes late replies to the right thread", async () => {
  const pending = new Map();
  const app = await chatWindow({
    generate: ({ sessionId }) =>
      new Promise((resolve) => pending.set(sessionId, resolve)),
  });
  try {
    const { find, button, send, requests } = app;
    await send("Long task");
    await until(() => pending.size === 1);
    find(".chat-bar .chat-new").click();
    await until(() => find(".chat-welcome"));
    await send("Quick question");
    await until(() => pending.size === 2);
    const [first, second] = requests();
    assert.notEqual(first.sessionId, second.sessionId);
    pending.get(second.sessionId)({
      text: "Quick reply",
      finishReason: "stop",
    });
    await until(() => find(".chat-prose")?.textContent === "Quick reply");
    assert.ok(find(".chat-tab .tab-signal"));
    pending.get(first.sessionId)({ text: "Long reply", finishReason: "stop" });
    await until(() => !find(".chat-tab .tab-signal"));
    assert.equal(find(".chat-prose").textContent, "Quick reply");
    button("Chat history").click();
    await until(() => find("dialog .chat-thread-title"));
    app
      .all("dialog .chat-thread-title")
      .find((el) => el.textContent.includes("Long task"))
      .click();
    await until(() => find(".chat-prose")?.textContent === "Long reply");
    assert.equal(app.all(".chat-scroll").length, 1);
    assert.equal(app.all(".chat-composer").length, 1);
    assert.equal(app.all(".chat-prose").length, 1);
    assert.equal(requests().length, 2);
  } finally {
    app.dom.window.close();
  }
});

test("Chat previews PDF text after explicit extraction and asks again before sending the prompt", async () => {
  const app = await chatWindow({
    onCommand: (command) => {
      if (command === "runner_ai_analyze_pdf")
        return { analysis: "Extracted example" };
      throw new Error("unexpected command");
    },
  });
  try {
    const { find, button, send, dom, calls, requests } = app;
    const input = find('.chat-composer input[type="file"]');
    const file = new dom.window.File(["%PDF-1.4"], "Confidential.pdf");
    file.arrayBuffer = async () => new TextEncoder().encode("%PDF-1.4").buffer;
    Object.defineProperty(input, "files", {
      value: [file],
      configurable: true,
    });
    input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    await until(() => find("dialog .chat-primary"));
    assert.ok(!calls.some((c) => c.command === "runner_ai_analyze_pdf"));
    assert.equal(requests().length, 0);
    find("dialog .chat-primary").click();
    await until(() => button("Attach text"));
    assert.equal(
      find(".chat-file-preview .chat-plain").textContent,
      "Extracted example",
    );
    button("Attach text").click();
    await until(() => find(".chat-chip"));
    assert.equal(requests().length, 0);
    await send("Summarize");
    await until(() => find(".chat-prose"));
    assert.match(
      requests()[0].request.messages[0].content[0].text,
      /Extracted example/,
    );
    assert.ok(!JSON.stringify(requests()[0].request).includes("JVBER"));
    assert.equal(
      calls.filter((c) => c.command === "runner_ai_analyze_pdf").length,
      1,
    );
  } finally {
    app.dom.window.close();
  }
});

test("Chat requires confirmation before Markdown export or deletion and supports renaming, pinning and search", async () => {
  const exported = [];
  const app = await chatWindow({
    onCommand: (command, args) => {
      if (command === "chat_export") {
        exported.push(args);
        return "savia-chat-test.md";
      }
      throw new Error("unexpected command");
    },
  });
  try {
    const { find, all, send, field } = app;
    const option = async (label) => {
      find(".chat-bar > button:last-child").click();
      await until(() => find("dialog .chat-menu-group"));
      all("dialog .chat-menu-action")
        .find((el) => el.textContent.trim() === label)
        .click();
    };
    await send("a unique prompt");
    await until(() => find(".chat-prose"));
    await option("Rename");
    await until(() => find("dialog form input"));
    field(find("dialog form input"), "Sprint review");
    find("dialog form [type=submit]").click();
    await until(() => !find("dialog"));
    await option("Pin chat");
    await until(() => find(".chat-sidebar .chat-thread-title .action-icon"));
    await option("Export Markdown");
    await until(() => find("dialog .chat-primary"));
    assert.equal(exported.length, 0);
    find("dialog .chat-primary").click();
    await until(() => find("dialog [role=status]"));
    assert.ok(
      find("dialog [role=status]").textContent.includes("savia-chat-test.md"),
    );
    assert.equal(exported.length, 1);
    assert.deepEqual(Object.keys(exported[0]), ["markdown"]);
    assert.match(exported[0].markdown, /Sprint review/);
    assert.match(exported[0].markdown, /a unique prompt/);
    find("dialog header button").click();
    await until(() => !find("dialog"));
    await option("Delete chat");
    await until(() => find("dialog .chat-primary.danger"));
    find("dialog .chat-quiet").click();
    await until(() => !find("dialog"));
    assert.ok(find(".chat-prose"));
    await option("Delete chat");
    await until(() => find("dialog .chat-primary.danger"));
    find("dialog .chat-primary.danger").click();
    await until(() => find(".chat-welcome"));
    assert.equal(find(".chat-sidebar .chat-thread-title"), null);
  } finally {
    app.dom.window.close();
  }
});

test("Chat templates insert editable text without submitting it and survive conversation switches", async () => {
  const app = await chatWindow();
  try {
    const { find, field, button, requests } = app;
    const area = () => find(".chat-composer textarea");
    field(area(), "Check names and dates.");
    button("Prompt templates").click();
    await until(() => button("Create template"));
    button("Create template").click();
    await until(() => find("dialog input[type=text]"));
    field(find("dialog input[type=text]"), "Review");
    assert.equal(find("dialog textarea").value, "Check names and dates.");
    find('dialog button[type="submit"]').click();
    await until(() => find("dialog .chat-preset-title"));
    find("dialog header button").click();
    await until(() => !find("dialog"));
    find(".chat-bar .chat-new").click();
    await until(() => !area().value);
    button("Prompt templates").click();
    await until(() => find("dialog .chat-preset-title"));
    find("dialog .chat-preset-title").click();
    await until(() => area().value === "Check names and dates.");
    assert.equal(requests().length, 0);
    assert.equal(app.snapshot(), null);
    await app.send("Use my edits");
    await until(() => find(".chat-reply .chat-message-actions"));
    assert.equal(requests()[0].request.messages[0].content, "Use my edits");
    assert.ok(
      !JSON.stringify(requests()[0]).includes("Check names and dates."),
    );
  } finally {
    app.dom.window.close();
  }
});

test("Chat can rate, fork or delete a reply without changing the original thread", async () => {
  const app = await chatWindow();
  try {
    const { find, all, button, send, requests } = app;
    const show = async () => {
      find('.chat-reply [aria-label="Message options"]').click();
      await until(() => button("Fork into a new chat"));
    };
    await send("Original");
    await until(() => find(".chat-prose"));
    await show();
    button("Helpful").click();
    await until(() => !find("dialog"));
    await show();
    assert.equal(button("Helpful").getAttribute("aria-pressed"), "true");
    button("Fork into a new chat").click();
    await until(() => all(".chat-sidebar .chat-thread-title").length === 2);
    assert.equal(requests().length, 1);
    assert.equal(all(".chat-prose").length, 1);
    await send("A new direction");
    await until(() => all(".chat-prose").length === 2);
    assert.notEqual(requests()[0].sessionId, requests()[1].sessionId);
    assert.ok(!JSON.stringify(requests()[1].request).includes("rating"));
    await show();
    button("Delete from here").click();
    await until(() => find("dialog .chat-primary.danger"));
    assert.equal(all(".chat-prose").length, 2);
    find("dialog .chat-primary.danger").click();
    await until(() => !find("dialog") && all(".chat-prose").length === 0);
    assert.equal(all(".chat-question").length, 1);
    const original = all(".chat-sidebar .chat-thread-title").find(
      (el) => el.querySelector("span").textContent === "Original",
    );
    original.click();
    await until(() => all(".chat-prose").length === 1);
    assert.equal(requests().length, 2);
  } finally {
    app.dom.window.close();
  }
});

test("Chat never replaces an unreadable saved model or rewrites a damaged local history", async () => {
  const app = await chatWindow({
    snapshot: {
      version: 1,
      threads: [],
      presets: [
        {
          id: crypto.randomUUID(),
          name: "Old model",
          settings: {
            model: "unexpected",
            transcription: "muse-ember-1.1",
            instructions: "",
          },
        },
      ],
      defaultPreset: null,
    },
  });
  try {
    const { find, send, calls } = app;
    assert.ok(find(".chat-foot .danger"));
    find(".chat-foot .danger").click();
    await until(() => find("dialog .chat-error"));
    assert.match(
      find("dialog .chat-error").textContent,
      /Could not unlock history/,
    );
    find("dialog header button").click();
    await until(() => !find("dialog"));
    await send("session only");
    await until(() => find(".chat-prose"));
    assert.ok(
      !calls.some(
        ({ command }) =>
          command === "chat_history_save" || command === "chat_history_clear",
      ),
    );
  } finally {
    app.dom.window.close();
  }
});

function connectedProvider(kind, id, name, overrides = {}) {
  return {
    kind,
    id: kind,
    connected: true,
    remembered: false,
    locked: false,
    live: true,
    endpoint: null,
    models: [{ ...goChatModels[0], id, name, training: false }],
    ...overrides,
  };
}

test("Chat searches the full Go catalog, sends the exact ID and asks before a training model is used", async () => {
  const app = await chatWindow();
  try {
    const { find, all, field, requests, send, button } = app;
    find(".chat-model").click();
    await until(
      () => all(".chat-model-list button").length === goChatModels.length,
    );
    assert.ok(goChatModels.length > 3);
    field(find(".catalog-search input"), "deepseek-v4-pro");
    await until(() => all(".chat-model-list button").length === 1);
    find(".chat-model-list button").click();
    await until(() => find(".chat-model").textContent === "DeepSeek V4 Pro");
    await send("Check routing");
    await until(() => find(".chat-prose"));
    assert.equal(requests()[0].model, "deepseek-v4-pro");
    assert.equal(requests()[0].provider, "opencode-go");
    assert.equal(requests()[0].trainingConfirmed, false);
    assert.equal(find("#model-agent").value, "muse-ember-1.1");

    find(".chat-model").click();
    await until(() => find('[data-model="opencode-go::beam-contributor"]'));
    find('[data-model="opencode-go::beam-contributor"]').click();
    await until(() => !find("dialog"));
    await send("Keep this draft");
    await until(() => find(".delivery-models"));
    assert.equal(requests().length, 1);
    assert.match(find("dialog").textContent, /training/);
    button("Cancel").click();
    await until(() => !find("dialog"));
    assert.equal(find(".chat-composer textarea").value, "Keep this draft");
    find(".chat-send").click();
    await until(() => find("dialog .chat-primary"));
    find("dialog .chat-primary").click();
    await until(() => requests().length === 2);
    assert.equal(requests()[1].model, "beam-contributor");
    assert.equal(requests()[1].trainingConfirmed, true);
  } finally {
    app.dom.window.close();
  }
});

test("Chat connects OpenAI without a Go profile, keeps the key out of conversation history, and disconnects without fallback", async () => {
  const provider = connectedProvider("openai", "gpt-example", "Example GPT");
  const app = await chatWindow({
    ready: false,
    onCommand: (cmd, args) => {
      if (cmd === "chat_provider_connect") {
        assert.deepEqual(Object.keys(args).sort(), [
          "apiKey",
          "baseUrl",
          "kind",
          "remember",
        ]);
        assert.equal(args.kind, "openai");
        assert.equal(args.remember, false);
        assert.equal(args.baseUrl, null);
        assert.equal(args.apiKey, "only-for-this-test");
        return provider;
      }
      if (cmd === "chat_provider_disconnect") {
        assert.equal(args.provider, "openai");
        return providerFixtures(false)[1];
      }
      throw Error("Unexpected " + cmd);
    },
  });
  try {
    const { find, field, send, requests, snapshot, document } = app;
    await until(() => find(".chat-access"));
    find(".chat-provider-toggle").click();
    await until(() => find('[data-provider="openai"]'));
    find('[data-provider="openai"]').click();
    await until(() => find('input[name="apiKey"]'));
    const password = find('input[name="apiKey"]');
    assert.equal(password.type, "password");
    assert.match(find("dialog").textContent, /ChatGPT subscription/);
    field(password, "only-for-this-test");
    find('dialog [type="submit"]').click();
    await until(() => find('[data-model="openai::gpt-example"]'));
    assert.equal(password.value, "");
    assert.equal(requests().length, 0);
    assert.equal(find(".chat-model").textContent, "Muse Ember 1.1");
    find('[data-model="openai::gpt-example"]').click();
    await until(() => !find(".chat-access") && !find("dialog"));
    find(".chat-save-state").click();
    await until(() => find("dialog .chat-primary"));
    find("dialog .chat-primary").click();
    await until(() => !find("dialog"));
    await send("Question for OpenAI");
    await until(() => snapshot()?.threads?.[0]?.messages.length === 2);
    assert.equal(requests()[0].provider, "openai");
    assert.equal(requests()[0].model, "gpt-example");
    assert.equal(snapshot().threads[0].settings.model, "openai::gpt-example");
    assert.equal(
      snapshot().threads[0].messages[1].model,
      "openai::gpt-example",
    );
    for (const value of [
      document.body.innerHTML,
      JSON.stringify(snapshot()),
      JSON.stringify(requests()),
    ])
      assert.ok(!value.includes("only-for-this-test"));
    find(".chat-provider-toggle").click();
    await until(() => find('[data-provider="openai"]'));
    find('[data-provider="openai"]').click();
    await until(() => find(".provider-detail .danger"));
    find(".provider-detail .danger").click();
    await until(() => find(".provider-detail .chat-primary.danger"));
    find(".provider-detail .chat-primary.danger").click();
    await until(() => find(".chat-access") && find(".provider-list"));
    assert.ok(find(".chat-send").disabled);
    assert.equal(find(".chat-model").textContent, "gpt-example");
    assert.equal(requests().length, 1);
    assert.equal(snapshot().threads[0].messages.length, 2);
  } finally {
    app.dom.window.close();
  }
});

test("Chat reviews a cross-provider comparison before either request and submits no secrets in the model payload", async () => {
  const providers = providerFixtures();
  providers[2] = connectedProvider(
    "anthropic",
    "claude-example",
    "Claude test",
  );
  const app = await chatWindow({ providers });
  try {
    const { find, button, requests, send, all } = app;
    find(".chat-model").click();
    await until(() => button("Compare models"));
    button("Compare models").click();
    await until(() => find(".chat-form-copy"));
    find('[data-model="anthropic::claude-example"]').click();
    await until(() => !find("dialog"));
    await send("Two distinct endpoints");
    await until(() => find(".delivery-models"));
    assert.equal(requests().length, 0);
    assert.equal(all(".delivery-models li").length, 2);
    assert.match(find("dialog").textContent, /another provider/);
    find("dialog .chat-primary").click();
    await until(() => all(".is-comparing .chat-prose").length === 2);
    assert.deepEqual(
      requests().map((r) => [r.provider, r.model]),
      [
        ["opencode-go", "muse-ember-1.1"],
        ["anthropic", "claude-example"],
      ],
    );
    for (const request of requests())
      assert.deepEqual(Object.keys(request.request), ["messages"]);
    all(".is-comparing .chat-reply .chat-quiet")[1].click();
    await until(() => !find(".is-comparing"));
    await send("Share the chosen answer");
    await until(() => find(".delivery-models"));
    assert.equal(requests().length, 2);
    find("dialog .chat-primary").click();
    await until(() => requests().length === 3);
    assert.equal(
      requests()[2].request.messages[1].content,
      "Answer by claude-example",
    );
    assert.equal(requests()[2].provider, "opencode-go");
  } finally {
    app.dom.window.close();
  }
});

test("Chat handles rejected keys without copying provider details to the page and preserves the active model", async () => {
  const app = await chatWindow({
    onCommand: (cmd, args) => {
      if (cmd === "chat_provider_connect") {
        assert.equal(args.remember, true);
        throw "CHAT_ACCESS_DENIED";
      }
      throw Error("Unexpected " + cmd);
    },
  });
  try {
    const { find, field, requests, document } = app;
    find(".chat-provider-toggle").click();
    await until(() => find('[data-provider="openrouter"]'));
    find('[data-provider="openrouter"]').click();
    await until(() => find("[name=apiKey]"));
    field(find("[name=apiKey]"), "sensitive-fixture");
    find("[name=remember]").click();
    find("dialog [type=submit]").click();
    await until(() => find("dialog [role=alert]"));
    assert.match(find("dialog").textContent, /permissions/);
    assert.equal(find("[name=apiKey]").value, "");
    assert.ok(!document.body.textContent.includes("sensitive-fixture"));
    assert.equal(find(".chat-model").textContent, "Muse Ember 1.1");
    assert.equal(requests().length, 0);
  } finally {
    app.dom.window.close();
  }
});

test("Chat keeps the previous catalog during a network failure and blocks a removed selection after refresh", async () => {
  const providers = providerFixtures();
  providers[3] = connectedProvider("openrouter", "vendor/one", "First model");
  let refreshes = 0;
  const app = await chatWindow({
    providers,
    onCommand: (cmd, args) => {
      if (cmd !== "chat_provider_refresh") throw Error("Unexpected " + cmd);
      assert.equal(args.provider, "openrouter");
      if (++refreshes === 1) throw "CHAT_CATALOG_UNAVAILABLE";
      if (refreshes === 3) throw "CHAT_ACCESS_DENIED";
      return connectedProvider("openrouter", "vendor/second", "Second model");
    },
  });
  try {
    const { find, field, requests, button } = app;
    find(".chat-model").click();
    await until(() => find('[data-model="openrouter::vendor/one"]'));
    find('[data-model="openrouter::vendor/one"]').click();
    await until(() => !find("dialog"));
    field(find(".chat-composer textarea"), "Unsent draft");
    find(".chat-provider-toggle").click();
    await until(() => find('[data-provider="openrouter"]'));
    find('[data-provider="openrouter"]').click();
    await until(() => button("Refresh models"));
    button("Refresh models").click();
    await until(() => find("dialog [role=alert]"));
    assert.match(find("dialog").textContent, /refresh the catalog/);
    assert.equal(find(".chat-model").textContent, "First model");
    assert.equal(find(".chat-send").disabled, false);
    button("Refresh models").click();
    await until(() => find(".chat-access") && !find("dialog [role=alert]"));
    assert.equal(find(".chat-model").textContent, "vendor/one");
    assert.equal(find(".chat-send").disabled, true);
    assert.equal(find(".chat-composer textarea").value, "Unsent draft");
    button("View models").click();
    await until(() => find('[data-model="openrouter::vendor/second"]'));
    assert.equal(find('[data-model="openrouter::vendor/one"]'), null);
    find('[data-model="openrouter::vendor/second"]').click();
    await until(() => !find(".chat-send").disabled);
    find(".chat-provider-toggle").click();
    await until(() => find('[data-provider="openrouter"]'));
    find('[data-provider="openrouter"]').click();
    await until(() => button("Refresh models"));
    button("Refresh models").click();
    await until(() => find(".chat-access") && find("dialog [role=alert]"));
    assert.match(find("dialog").textContent, /permissions/);
    assert.equal(button("View models").disabled, true);
    assert.equal(find(".chat-send").disabled, true);
    assert.equal(find(".chat-composer textarea").value, "Unsent draft");
    assert.equal(requests().length, 0);
  } finally {
    app.dom.window.close();
  }
});

test("Chat binds a compatible API to its confirmed endpoint and sends the catalog ID without host or key fields", async () => {
  const id = "compatible-" + "b".repeat(32);
  const endpoint = "https://chat.example.org/v1";
  const provider = connectedProvider("compatible", "model-1", "Custom model", {
    id,
    endpoint,
  });
  const app = await chatWindow({
    onCommand: (cmd, args) => {
      if (cmd !== "chat_provider_connect") throw Error("Unexpected " + cmd);
      assert.equal(args.kind, "compatible");
      assert.equal(args.baseUrl, endpoint);
      assert.equal(args.remember, false);
      assert.equal(args.apiKey, "synthetic-form-value");
      return provider;
    },
  });
  try {
    const { find, field, send, requests, all } = app;
    await send("Keep this turn");
    await until(() => find(".chat-prose"));
    find(".chat-provider-toggle").click();
    await until(() => find('[data-provider="compatible"]'));
    find('[data-provider="compatible"]').click();
    await until(() => find('input[name="baseUrl"]'));
    field(find('input[name="baseUrl"]'), endpoint);
    field(find('input[name="apiKey"]'), "synthetic-form-value");
    find('dialog [type="submit"]').click();
    await until(() => find('[data-model^="compatible-"]'));
    assert.match(find(".catalog-model").textContent, /chat\.example\.org/);
    find('[data-model^="compatible-"]').click();
    await until(() => !find("dialog"));
    await send("Follow up");
    await until(() => find(".delivery-models"));
    assert.equal(requests().length, 1);
    assert.match(
      find(".delivery-models").textContent,
      /https:\/\/chat\.example\.org\/v1(?:\s|$)/,
    );
    assert.deepEqual(
      all(".delivery-scope b").map((n) => n.textContent),
      ["1", "0"],
    );
    find("dialog .chat-primary").click();
    await until(() => requests().length === 2);
    const request = requests()[1];
    assert.equal(request.provider, id);
    assert.equal(request.model, "model-1");
    assert.equal(request.request.messages.length, 3);
    assert.doesNotMatch(
      JSON.stringify(request),
      /synthetic-form-value|chat\.example\.org/,
    );
  } finally {
    app.dom.window.close();
  }
});

function planProvider(connected = false) {
  const id = "chatgpt-" + "a".repeat(32);
  return {
    kind: "chatgpt",
    id: connected ? id : "chatgpt",
    connected,
    remembered: connected,
    live: connected,
    locked: false,
    endpoint: null,
    accounts: connected
      ? [{ id, label: "d•••@example.org · aaaaaa", connected: true }]
      : [],
    revocationUnconfirmed: false,
    welcome: false,
    issue: null,
    models: connected
      ? [
          {
            ...goChatModels[0],
            id: "personal-gpt",
            name: "Personal GPT",
            temperature: false,
            topP: false,
            stop: false,
            training: false,
            output: null,
            efforts: ["low", "high"],
          },
        ]
      : [],
  };
}

test("Personal Chat signs in in the browser and sends only the selected account ID and supported options", async () => {
  const plan = planProvider(true);
  const providers = [...providerFixtures(false), planProvider()];
  let login;
  const app = await chatWindow({
    ready: false,
    providers,
    onCommand: (command, args) => {
      if (command === "chat_plan_usage") return;
      if (command === "chat_plan_cancel") return true;
      assert.equal(command, "chat_plan_manage");
      if (args.action === "login") {
        login = args;
        assert.match(args.attempt, /^[a-f0-9-]{36}$/);
        return { ...plan, live: false, models: [], welcome: true };
      }
      if (args.action === "refresh") {
        assert.equal(args.account, plan.id);
        return plan;
      }
      if (args.action === "logout")
        return {
          ...planProvider(),
          accounts: [{ ...plan.accounts[0], connected: false }],
          revocationUnconfirmed: true,
        };
      throw new Error("Unexpected request");
    },
  });
  try {
    const { find, button, send, calls, requests } = app;
    await until(() => find(".chat-access"));
    find(".chat-provider-toggle").click();
    await until(() => find('[data-provider="chatgpt"]'));
    find('[data-provider="chatgpt"]').click();
    await until(() => find(".plan-sign-in"));
    assert.equal(find('dialog input[type="password"]'), null);
    assert.match(find("dialog").textContent, /plan allowance or credits/);
    find(".plan-sign-in").click();
    await until(() => find(".plan-welcome"));
    assert.equal(login.account, undefined);
    assert.equal(requests().length, 0);
    find(".plan-welcome .chat-primary").click();
    await until(() => find("[data-model]") || button("View models"));
    if (button("View models")) button("View models").click();
    const model = plan.id + "::personal-gpt";
    await until(() => find('[data-model="' + model + '"]'));
    assert.match(find(".chat-model").textContent, /Muse Ember/);
    find('[data-model="' + model + '"]').click();
    await until(() => find(".plan-notice"));
    find(".plan-notice .plan-usage").click();
    await until(() => calls.some((c) => c.command === "chat_plan_usage"));
    assert.match(find(".plan-notice").textContent, /Using ChatGPT plan/);
    button("Model settings").click();
    await until(() => find("dialog .chat-advanced"));
    assert.ok(find('input[name="contextTurns"]'));
    for (const field of ["maxTokens", "topP", "temperature", "stop"])
      assert.equal(find('dialog [name="' + field + '"]'), null);
    button("Close").click();
    await until(() => !find("dialog"));
    await send("Use my subscription");
    await until(() => find(".chat-prose") && !find(".chat-live"));
    const [request] = requests();
    assert.equal(request.provider, plan.id);
    assert.equal(request.model, "personal-gpt");
    assert.deepEqual(Object.keys(request.request), ["messages"]);
    assert.doesNotMatch(
      JSON.stringify([request, login]),
      /apiKey|client_id|access_token|refresh_token|example.org/,
    );
    find(".chat-provider-toggle").click();
    await until(() => find('[data-provider="chatgpt"]'));
    find('[data-provider="chatgpt"]').click();
    await until(() => find(".plan-account .danger"));
    find(".plan-account .danger").click();
    await until(() => find(".chat-actions .danger"));
    find(".chat-actions .danger").click();
    await until(() => find(".plan-return"));
    assert.match(find("dialog").textContent, /did not confirm revocation/);
    assert.ok(find(".chat-access"));
    assert.match(find(".chat-model").textContent, /personal-gpt/);
    assert.equal(requests().length, 1);
    assert.equal(
      calls.filter((c) => c.command === "chat_provider_connect").length,
      0,
    );
  } finally {
    app.dom.window.close();
  }
});

test("ChatGPT sign-in can be canceled and denied without creating a connection", async () => {
  let cancel;
  let first;
  const app = await chatWindow({
    providers: [...providerFixtures(false), planProvider()],
    ready: false,
    onCommand: (command, args) => {
      if (command === "chat_plan_cancel") {
        assert.equal(args.attempt, first);
        cancel("CHAT_PLAN_CANCELLED");
        return true;
      }
      assert.equal(command, "chat_plan_manage");
      if (!first) {
        first = args.attempt;
        return new Promise((_, reject) => {
          cancel = reject;
        });
      }
      assert.notEqual(args.attempt, first);
      throw "CHAT_PLAN_DENIED";
    },
  });
  try {
    const { find, requests, calls } = app;
    await until(() => find(".plan-start-chatgpt"));
    find(".plan-start-chatgpt").click();
    await until(() => find(".plan-sign-in"));
    assert.equal(
      calls.some((c) => c.command === "chat_plan_manage"),
      false,
    );
    assert.equal(find('dialog input[type="password"]'), null);
    find(".plan-sign-in").click();
    await until(() => find(".plan-pending"));
    find(".plan-pending button").click();
    await until(
      () => find(".plan-sign-in") && find(".plan-detail [role=alert]"),
    );
    assert.match(find(".plan-detail").textContent, /Sign-in canceled/);
    find(".plan-sign-in").click();
    await until(() => find(".plan-detail .chat-error"));
    assert.match(
      find(".plan-detail").textContent,
      /Plan access wasn’t granted/,
    );
    assert.ok(find(".chat-access"));
    assert.equal(requests().length, 0);
  } finally {
    app.dom.window.close();
  }
});

test("A verified ChatGPT identity requires explicit plan consent before model discovery", async () => {
  const plan = planProvider(true);
  const pending = {
    ...planProvider(),
    accounts: [{ ...plan.accounts[0], connected: false, needsConsent: true }],
  };
  const app = await chatWindow({
    ready: false,
    providers: [...providerFixtures(false), pending],
    onCommand: (command, args) => {
      assert.equal(command, "chat_plan_manage");
      assert.equal(args.account, plan.id);
      if (args.action === "refresh") return plan;
      assert.equal(args.action, "login");
      return { ...plan, live: false, models: [], welcome: true };
    },
  });
  try {
    const { find, button, calls, requests } = app;
    await until(() => find(".plan-start-chatgpt"));
    find(".plan-start-chatgpt").click();
    await until(() => find(".plan-enable"));
    assert.match(
      find(".plan-account").textContent,
      /permission is still needed/,
    );
    assert.ok(button("Sign out"));
    assert.equal(button("View models"), undefined);
    const operations = () =>
      calls
        .filter((c) => c.command === "chat_plan_manage")
        .map((c) => c.args.action);
    assert.deepEqual(operations(), []);
    find(".plan-enable").click();
    await until(() => find(".plan-welcome"));
    assert.deepEqual(operations(), ["login", "refresh"]);
    assert.equal(requests().length, 0);
  } finally {
    app.dom.window.close();
  }
});

test("ChatGPT account changes never redirect a thread to a matching model on another account", async () => {
  const plan = planProvider(true);
  const second = "chatgpt-" + "b".repeat(32);
  plan.accounts.push({
    id: second,
    label: "w•••@example.org · bbbbbb",
    connected: true,
  });
  const app = await chatWindow({
    providers: [...providerFixtures(), plan],
    onCommand: (command, args) => {
      assert.equal(command, "chat_plan_manage");
      assert.ok([plan.id, second].includes(args.account));
      assert.ok(["select", "refresh"].includes(args.action));
      const live = args.action === "refresh";
      return {
        ...plan,
        id: args.account,
        live,
        models: live ? plan.models : [],
      };
    },
  });
  try {
    const { find, field, calls, send, requests, button } = app;
    const model = '[data-model="' + plan.id + '::personal-gpt"]';
    find(".chat-model").click();
    await until(() => find(model));
    find(model).click();
    await until(() => find(".plan-notice"));
    await send("Private to account A");
    await until(() => find(".chat-prose") && !find(".chat-live"));
    field(find(".chat-composer textarea"), "Keep this draft on A");
    const switchAccount = async (id) => {
      find(".chat-provider-toggle").click();
      await until(() => find('[data-provider="chatgpt"]'));
      find('[data-provider="chatgpt"]').click();
      await until(() => button("Use account"));
      button("Use account").click();
      await until(() =>
        calls.some(
          (c) =>
            c.command === "chat_plan_manage" &&
            c.args.action === "refresh" &&
            c.args.account === id,
        ),
      );
      await until(() => button("View models"));
      button("Close").click();
      await until(() => !find("dialog"));
    };
    await switchAccount(second);
    await until(() => find(".chat-access"));
    assert.match(find(".chat-access").textContent, /another ChatGPT account/);
    assert.equal(find(".chat-send").disabled, true);
    assert.equal(find(".plan-notice"), null);
    assert.equal(requests().length, 1);
    await switchAccount(plan.id);
    await until(() => find(".plan-notice") && !find(".chat-send").disabled);
    assert.equal(find(".chat-composer textarea").value, "Keep this draft on A");
    assert.equal(requests().length, 1);
    find(".chat-send").click();
    await until(() => requests().length === 2 && !find(".chat-live"));
    assert.deepEqual(
      requests().map((r) => r.provider),
      [plan.id, plan.id],
    );
  } finally {
    app.dom.window.close();
  }
});

test("ChatGPT plan limits pause sends until the user resumes, with no fallback or automatic retry", async () => {
  const plan = planProvider(true);
  const app = await chatWindow({
    providers: [...providerFixtures(), plan],
    generate: async (args) => {
      args.onDelta.onmessage("Partial");
      throw "CHAT_PLAN_LIMIT";
    },
    onCommand: (command, args) => {
      if (command === "chat_plan_usage") return;
      assert.equal(command, "chat_plan_manage");
      assert.equal(args.action, "refresh");
      assert.equal(args.account, plan.id);
      return plan;
    },
  });
  try {
    const { find, field, calls, send, requests, button } = app;
    const model = '[data-model="' + plan.id + '::personal-gpt"]';
    find(".chat-model").click();
    await until(() => find(model));
    find(model).click();
    await until(() => find(".plan-notice"));
    await send("First");
    await until(() => find(".plan-notice.paused") && !find(".chat-live"));
    field(find(".chat-composer textarea"), "Unsent second question");
    assert.equal(find(".chat-send").disabled, true);
    assert.match(find(".chat-access").textContent, /usage limit/);
    assert.equal(
      calls.filter((c) => c.command === "chat_plan_manage").length,
      0,
    );
    find(".plan-notice .plan-usage").click();
    await until(() => calls.some((c) => c.command === "chat_plan_usage"));
    assert.equal(requests().length, 1);
    find(".plan-resume").click();
    await until(
      () => !find(".plan-notice.paused") && !find(".chat-send").disabled,
    );
    assert.equal(requests().length, 1);
    assert.equal(
      find(".chat-composer textarea").value,
      "Unsent second question",
    );
  } finally {
    app.dom.window.close();
  }
});

test("The standard build does not advertise plan sign-in and can open Claude connectors without a key or chat data", async () => {
  const app = await chatWindow({
    onCommand: (command, args) => {
      assert.equal(command, "chat_open_claude");
      assert.equal(Object.keys(args).length, 0);
    },
  });
  try {
    const { find, calls, requests, field } = app;
    field(find(".chat-composer textarea"), "Draft stays on this device");
    find(".chat-provider-toggle").click();
    await until(() => find('[data-provider="anthropic"]'));
    assert.equal(find('[data-provider="chatgpt"]'), null);
    find('[data-provider="anthropic"]').click();
    await until(() => find(".claude-connector summary"));
    assert.match(
      find("dialog").textContent,
      /separate from your Claude subscription/,
    );
    find(".claude-connector summary").click();
    find(".claude-connector button").click();
    await until(() => calls.some((c) => c.command === "chat_open_claude"));
    assert.equal(
      calls.some((c) => c.command === "chat_provider_connect"),
      false,
    );
    assert.equal(requests().length, 0);
    assert.equal(
      find(".chat-composer textarea").value,
      "Draft stays on this device",
    );
  } finally {
    app.dom.window.close();
  }
});

async function previewFile(app, name, source) {
  const { find, dom } = app;
  await until(() => find(".agent-import input"));
  const input = find(".agent-import input");
  const file = new dom.window.File([source], name);
  file.text = async () => source;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
}

async function manageLibrary(app, tab) {
  await until(
    () => app.document.activeElement === app.find(".chat-composer textarea"),
  );
  app.find(`[data-picker="${tab}"]`).click();
  await until(() => app.button("Manage " + tab));
  app.button("Manage " + tab).click();
  await until(() => app.find(".agent-import input"));
}

test("Four portable skills are built in and only selected instructions reach the chosen model", async () => {
  const app = await chatWindow();
  try {
    const { find, all, button, requests, send, field } = app;
    await manageLibrary(app, "skills");
    const model = find(".chat-model").textContent;
    const card = (name) =>
      all(".agent-card-select").find(
        (el) => el.querySelector("strong")?.textContent === name,
      );
    const source = (name) =>
      readFileSync(
        path.resolve(root, "../../docs/companion/skills", name, "SKILL.md"),
        "utf8",
      );
    assert.equal(all(".agent-card-select").length, 8);
    await previewFile(app, "SKILL.md", source("meeting-decisions"));
    await until(() => find(".agent-editor .agent-instructions"));
    assert.match(find("dialog").textContent, /Review imported skill/);
    assert.equal(button("Save").disabled, true);
    assert.match(find(".agent-error").textContent, /already exists/);
    field(find(".agent-editor input"), "local-meeting-decisions");
    await until(() => !button("Save").disabled);
    button("Cancel").click();
    await until(() => find(".agent-import input"));
    assert.equal(card("local-meeting-decisions"), undefined);
    const selected = [];
    const unselected = [];
    for (const name of [
      "meeting-decisions",
      "compare-options",
      "check-figures",
      "issue-reproduction",
    ]) {
      const body = source(name)
        .split(/\r?\n---\r?\n/)[1]
        .trim();
      assert.ok(body.length > 0);
      assert.equal(card(name).getAttribute("aria-pressed"), "false");
      if (selected.length < 2) {
        card(name).click();
        await until(() => card(name).getAttribute("aria-pressed") === "true");
        selected.push(body);
      } else unselected.push(body);
    }
    button("Apply selection").click();
    await until(() => !find("dialog"));
    assert.equal(find(".chat-model").textContent, model);
    assert.equal(requests().length, 0);
    assert.equal(app.snapshot(), null);
    await send("Compare the proposals from the meeting.");
    await until(() => find(".chat-prose"));
    assert.equal(requests().length, 1);
    const [request] = requests();
    assert.equal(request.agent, undefined);
    const instructions = request.request.messages.find(
      (message) => message.role === "system",
    ).content;
    for (const body of selected) assert.ok(instructions.includes(body));
    for (const body of unselected) assert.ok(!instructions.includes(body));
  } finally {
    app.dom.window.close();
  }
});

test("Codex and OpenCode discovery reads only a chosen file and previews without enabling tools or changing model", async () => {
  const entries = [
    {
      id: "local-0000000000000001",
      name: "project-notes",
      source: "shared",
      kind: "skill",
      bytes: 150,
      resources: true,
    },
    {
      id: "local-0000000000000002",
      name: "research",
      source: "codex",
      kind: "skill",
      bytes: 400,
      resources: false,
    },
    {
      id: "local-0000000000000003",
      name: "reader",
      source: "codex",
      kind: "agent",
      bytes: 180,
      resources: false,
    },
    {
      id: "local-0000000000000004",
      name: "team/check",
      source: "opencode",
      kind: "agent",
      bytes: 300,
      resources: false,
    },
  ];
  const files = [
    "---\nname: project-notes\ndescription: Check key facts\nallowed-tools: Bash\n---\nList exact numbers first.",
    "---\nname: research\ndescription: Unselected\n---\nNever included.",
    'name = "Reader"\ndescription = "Find inconsistencies"\nmodel = "some-original-model"\nsandbox_mode = "read-only"\ndeveloper_instructions = "Find conflicting claims."',
    "---\ndescription: Verify the text\nmode: subagent\npermission:\n  edit: allow\n---\nVerify names.",
  ];
  const app = await chatWindow({
    onCommand: (command, args) => {
      if (command === "chat_local_sources") return { entries, skipped: 0 };
      if (command === "chat_local_read") {
        assert.deepEqual(Object.keys(args), ["id"]);
        return files[entries.findIndex((e) => e.id === args.id)];
      }
      throw new Error("Unexpected command " + command);
    },
  });
  try {
    const { find, all, button, calls, field, send, requests } = app;
    const reads = () =>
      calls
        .filter((c) => c.command === "chat_local_read")
        .map((c) => c.args.id);
    await manageLibrary(app, "skills");
    const model = find(".chat-model").textContent;
    assert.equal(
      calls.filter((c) => c.command.startsWith("chat_local_")).length,
      0,
    );
    button("Codex and OpenCode").click();
    await until(() => all(".agent-local-row").length === 2);
    assert.deepEqual(reads(), []);
    field(find(".agent-local-controls select"), "shared");
    await until(() => all(".agent-local-row").length === 1);
    assert.match(find(".agent-local-row").textContent, /Has resources/);
    find(".agent-local-row").click();
    await until(() => find(".agent-editor .agent-instructions"));
    assert.equal(
      find(".agent-editor .agent-instructions").value,
      "List exact numbers first.",
    );
    assert.match(find(".agent-import-notice").textContent, /Only text/);
    assert.deepEqual(reads(), [entries[0].id]);
    button("Cancel").click();
    await until(() => all(".agent-local-row").length === 1);
    assert.equal(find(".agent-local-controls select").value, "shared");
    assert.equal(app.snapshot(), null);
    find(".agent-local-row").click();
    await until(() => button("Save"));
    button("Save").click();
    await until(() => button("Delete · project-notes"));
    assert.equal(
      find(".agent-card-select").getAttribute("aria-pressed"),
      "false",
    );
    button("Codex and OpenCode").click();
    await until(() => all(".agent-local-row").length === 2);
    all(".agent-local .agent-tabs button")[1].click();
    await until(() => find(".agent-local-row")?.textContent.includes("reader"));
    field(find(".agent-local .agent-search input"), "team");
    await until(() => all(".agent-local-row").length === 1);
    find(".agent-local-row").click();
    await until(() => find(".agent-editor .agent-instructions"));
    assert.equal(
      find(".agent-editor .agent-instructions").value,
      "Verify names.",
    );
    assert.equal(all(".agent-editor input:checked").length, 0);
    button("Cancel").click();
    await until(() => find(".agent-local-controls input"));
    field(find(".agent-local-controls input"), "reader");
    await until(() => find(".agent-local-row")?.textContent.includes("reader"));
    find(".agent-local-row").click();
    await until(() => find(".agent-editor .agent-instructions"));
    assert.equal(find(".agent-editor input").value, "Reader");
    assert.equal(
      find(".agent-editor .agent-instructions").value,
      "Find conflicting claims.",
    );
    assert.match(find(".agent-model-hint").textContent, /some-original-model/);
    assert.equal(all(".agent-editor input:checked").length, 0);
    assert.equal(button("Save").disabled, true);
    field(find(".agent-editor select"), "");
    await until(() => !button("Save").disabled);
    button("Save").click();
    await until(() => button("Delete · Reader"));
    find(".agent-card-select").click();
    await until(
      () => find(".agent-card-select").getAttribute("aria-pressed") === "true",
    );
    button("Apply selection").click();
    await until(() => !find("dialog"));
    assert.equal(find(".chat-model").textContent, model);
    assert.equal(app.snapshot(), null);
    assert.equal(requests().length, 0);
    await send("Check this text.");
    await until(() => find(".chat-prose"));
    const [request] = requests();
    assert.equal(request.agent, undefined);
    const outgoing = JSON.stringify(request.request);
    assert.match(outgoing, /Find conflicting claims/);
    assert.doesNotMatch(
      outgoing,
      /exact numbers|Never included|Verify names|some-original-model|sandbox_mode|permission|Bash/,
    );
    assert.deepEqual(reads(), [
      entries[0].id,
      entries[0].id,
      entries[3].id,
      entries[2].id,
    ]);
  } finally {
    app.dom.window.close();
  }
});

test("Manual agent files work without discovery and never enable permissions", async () => {
  const app = await chatWindow();
  try {
    await manageLibrary(app, "agents");
    await previewFile(app, "preset.toml", 'model = "model-only"');
    await until(() => app.find(".agent-error"));
    assert.equal(app.find(".agent-editor"), null);
    await previewFile(
      app,
      "codex.toml",
      'name = "Notes"\ndescription = "Check notes"\ndeveloper_instructions = "Verify each note."',
    );
    await until(() => app.find(".agent-editor .agent-instructions"));
    assert.equal(app.find(".agent-editor input").value, "Notes");
    app.button("Cancel").click();
    await previewFile(
      app,
      "verifier.md",
      "---\ndescription: Review docs\ntools:\n  bash: true\n---\nCheck the claims.",
    );
    await until(() => app.find(".agent-editor .agent-instructions"));
    assert.equal(app.find(".agent-editor input").value, "verifier");
    assert.equal(app.all(".agent-editor input:checked").length, 0);
    app.button("Save").click();
    await until(() => app.button("Delete · verifier"));
    assert.equal(app.requests().length, 0);
    assert.equal(
      app.calls.filter((c) => c.command.startsWith("chat_local_")).length,
      0,
    );
  } finally {
    app.dom.window.close();
  }
});

test("Changed local files cannot populate an editor or send instructions", async () => {
  const app = await chatWindow({
    onCommand: (command) => {
      if (command === "chat_local_sources")
        return {
          entries: [
            {
              id: "local-ffffffffffffffff",
              name: "changed",
              kind: "skill",
              source: "shared",
              resources: false,
              bytes: 80,
            },
          ],
          skipped: 0,
        };
      throw new Error("CHAT_LOCAL_CHANGED");
    },
  });
  try {
    await manageLibrary(app, "skills");
    app.button("Codex and OpenCode").click();
    await until(() => app.find(".agent-local-row"));
    app.find(".agent-local-row").click();
    await until(() => app.find(".agent-error"));
    assert.match(app.find(".agent-error").textContent, /changed/);
    assert.equal(app.find(".agent-editor"), null);
    assert.equal(app.snapshot(), null);
    assert.equal(app.requests().length, 0);
  } finally {
    app.dom.window.close();
  }
});

test("Agent and skill library supports editing, Pi tool rounds, opt-in restore and removal", async () => {
  let round = 0;
  const app = await chatWindow({
    // JSDOM does not expose the browser's structuredClone used by Pi.
    prepareChatWindow: (view) => {
      view.structuredClone = globalThis.structuredClone;
    },
    generate: (args) => {
      if (!args.agent) return { text: "Standard reply", finishReason: "stop" };
      round++;
      if (round === 1)
        return {
          text: "",
          finishReason: "toolCalls",
          calls: [
            {
              id: "calc",
              name: "calculator",
              arguments: { expression: "5+7" },
            },
            {
              id: "skill",
              name: "read_skill",
              arguments: { name: "meeting-notes" },
            },
          ],
        };
      if (round === 2)
        return {
          text: "",
          finishReason: "toolCalls",
          calls: [
            {
              id: "plan",
              name: "plan",
              arguments: { items: ["Review", "Share"] },
            },
          ],
        };
      return { text: "Twelve. Review and share.", finishReason: "stop" };
    },
    onCommand: (command) => {
      if (command === "chat_agent_end") return true;
      throw new Error("Unexpected command " + command);
    },
  });
  let stored;
  try {
    const { find, all, button, field, send, requests, calls } = app;
    await until(
      () => app.document.activeElement === find(".chat-composer textarea"),
    );
    find('[data-picker="skills"]').click();
    await until(() => button("Manage skills"));
    button("Manage skills").click();
    await until(() => button("Create skill"));
    button("Create skill").click();
    await until(() => find(".agent-editor .agent-instructions"));
    const skillFields = all(
      ".agent-editor > label :is(input, .agent-description)",
    );
    field(skillFields[0], "meeting-notes");
    field(skillFields[1], "Summarize decisions");
    field(
      find(".agent-editor .agent-instructions"),
      "List decisions and owners.",
    );
    button("Save").click();
    await until(() => button("Duplicate · meeting-notes"));
    button("Duplicate · meeting-notes").click();
    await until(() => find(".agent-editor"));
    assert.equal(find(".agent-editor input").value, "meeting-notes-copy");
    button("Save").click();
    await until(() => button("Delete · meeting-notes-copy"));
    button("Delete · meeting-notes-copy").click();
    await until(() => find("dialog .chat-primary.danger"));
    find("dialog .chat-primary.danger").click();
    await until(() => !button("Delete · meeting-notes-copy"));

    find("dialog .agent-tabs button").click();
    await until(() => button("Create agent"));
    button("Create agent").click();
    await until(() => find(".agent-editor .agent-instructions"));
    const agentFields = all(
      ".agent-editor > label :is(input, .agent-description)",
    );
    field(agentFields[0], "Meeting analyst");
    field(agentFields[1], "Review meetings");
    field(
      find(".agent-editor .agent-instructions"),
      "Check decisions carefully.",
    );
    for (const label of [
      "meeting-notes",
      "Calculator",
      "Plan checklist",
      "Read skill",
    ]) {
      const control = all(".agent-check").find((el) =>
        el.textContent.includes(label),
      );
      assert.ok(control, label);
      control.querySelector("input").click();
    }
    button("Save").click();
    await until(() => button("Duplicate · Meeting analyst"));
    button("Duplicate · Meeting analyst").click();
    await until(() => find(".agent-editor"));
    button("Save").click();
    await until(() => button("Delete · Meeting analyst (copy)"));
    button("Delete · Meeting analyst (copy)").click();
    await until(() => find("dialog .chat-primary.danger"));
    find("dialog .chat-primary.danger").click();
    await until(() => !button("Delete · Meeting analyst (copy)"));
    const card = all(".agent-card-select").find((el) =>
      el.textContent.includes("Meeting analyst"),
    );
    card.click();
    await until(() => card.getAttribute("aria-pressed") === "true");
    button("Apply selection").click();
    await until(
      () =>
        !find("dialog") &&
        find('[data-picker="agents"]')?.textContent.includes("Meeting analyst"),
    );
    assert.equal(requests().length, 0, "library changes must not send");
    await send("Calculate and plan");
    await until(() => find(".chat-prose")?.textContent.includes("Twelve"));
    assert.equal(requests().length, 3);
    assert.deepEqual(JSON.parse(JSON.stringify(requests()[0].agent.tools)), [
      "calculator",
      "plan",
      "read_skill",
    ]);
    assert.deepEqual(JSON.parse(JSON.stringify(requests()[1].agent.results)), [
      { id: "calc", text: "12", isError: false },
      { id: "skill", text: "List decisions and owners.", isError: false },
    ]);
    assert.deepEqual(JSON.parse(JSON.stringify(requests()[2].agent.results)), [
      { id: "plan", text: "Recorded 2 steps.", isError: false },
    ]);
    assert.equal(requests()[0].agent.runId, requests()[2].agent.runId);
    assert.equal(new Set(requests().map((r) => r.requestId)).size, 3);
    assert.ok(calls.some((c) => c.command === "chat_agent_end"));
    find(".agent-activity summary").click();
    await until(() => all(".agent-plan input").length === 2);
    assert.match(find(".agent-activity").textContent, /2 steps/);
    assert.equal(
      find(".agent-activity").textContent.includes(
        "List decisions and owners.",
      ),
      false,
    );
    assert.equal(app.snapshot(), null);
    find(".chat-foot button:last-child").click();
    await until(() => find("dialog .chat-primary"));
    find("dialog .chat-primary").click();
    await until(() => app.snapshot()?.agentLibrary?.agents.length === 1);
    stored = app.snapshot();
    assert.equal(stored.agentLibrary.skills[0].name, "meeting-notes");
  } finally {
    app.dom.window.close();
  }

  const restored = await chatWindow({ snapshot: stored });
  try {
    const { find, all, button, requests, send } = restored;
    find(".chat-history-toggle").click();
    await until(() => find("dialog .chat-thread-title"));
    find("dialog .chat-thread-title").click();
    await until(() =>
      find('[data-picker="agents"]')?.textContent.includes("Meeting analyst"),
    );
    assert.equal(requests().length, 0);
    await until(
      () => restored.document.activeElement === find(".chat-composer textarea"),
    );
    find('[data-picker="skills"]').click();
    await until(() => button("Manage skills"));
    button("Manage skills").click();
    await until(() => button("Delete · meeting-notes"));
    button("Delete · meeting-notes").click();
    await until(() => find("dialog .chat-primary.danger"));
    find("dialog .chat-primary.danger").click();
    await until(() => !button("Delete · meeting-notes"));
    find("dialog header button").click();
    await until(() => !find("dialog"));
    button("Use standard chat").click();
    await until(() =>
      find('[data-picker="agents"]')?.textContent.includes("Agents"),
    );
    await send("A normal question");
    await until(() =>
      all(".chat-prose").some(
        (el) => el.textContent === "Answer by muse-ember-1.1",
      ),
    );
    assert.equal(requests().length, 1);
    assert.equal(requests()[0].agent, undefined);
    assert.deepEqual(
      JSON.parse(JSON.stringify(requests()[0].request.messages.at(-1))),
      { role: "user", content: "A normal question" },
    );
  } finally {
    restored.dom.window.close();
  }
});

test("Pi cancellation and invalid tool responses stop without automatic retries", async () => {
  let reject;
  let rounds = 0;
  const app = await chatWindow({
    generate: ({ onDelta }) => {
      if (rounds++)
        return {
          text: "",
          finishReason: "toolCalls",
          calls: [{ id: "bad", name: "unavailable", arguments: {} }],
        };
      onDelta.onmessage("Partial work");
      return new Promise((_, fail) => {
        reject = fail;
      });
    },
    onCommand: (command) => {
      if (command === "chat_cancel") {
        reject("CHAT_CANCELLED");
        return true;
      }
      if (command === "chat_agent_end") return true;
      throw new Error("Unexpected command " + command);
    },
  });
  try {
    const { find, all, button, send, requests, calls } = app;
    await until(
      () => app.document.activeElement === find(".chat-composer textarea"),
    );
    find('[data-picker="agents"]').click();
    await until(() => find(".agent-quick-list button"));
    const planner = all(".agent-quick-list button").find((el) =>
      el.textContent.startsWith("Planner"),
    );
    assert.ok(planner);
    planner.click();
    await send("Plan a review");
    await until(() => find(".chat-live")?.textContent.includes("Partial work"));
    button("Stop generating").click();
    await until(() =>
      find(".chat-reply")?.textContent.includes("Reply stopped"),
    );
    assert.equal(
      calls.find((c) => c.command === "chat_cancel").args.requestId,
      requests()[0].requestId,
    );
    assert.equal(requests().length, 1);
    await send("Try a different plan");
    await until(
      () =>
        find(".chat-reply") &&
        app.document.body.textContent.includes(
          "couldn’t complete the tool call",
        ),
    );
    assert.equal(requests().length, 2);
    assert.equal(calls.filter((c) => c.command === "chat_agent_end").length, 2);
  } finally {
    app.dom.window.close();
  }
});

test("A provider list that resolves after timeout cannot replace a newer Retry", async () => {
  const pending = [];
  let retry = false;
  let expire;
  let started;
  const firstList = new Promise((resolve) => {
    started = resolve;
  });
  const fresh = providerFixtures();
  fresh[1] = connectedProvider("openai", "gpt-example", "Fresh model");
  const opening = chatWindow({
    listProviders: () => {
      if (retry) return fresh;
      started();
      return new Promise((resolve) => pending.push(resolve));
    },
    prepareChatWindow: (view) => {
      // Only the provider list's 30 second deadline is controlled. Other UI
      // timers continue to run normally, so the production bundle stays intact.
      const set = view.setTimeout.bind(view);
      const clear = view.clearTimeout.bind(view);
      let id = -1;
      view.setTimeout = (callback, delay, ...args) => {
        if (delay !== 30_000) return set(callback, delay, ...args);
        expire = () => callback(...args);
        return id--;
      };
      view.clearTimeout = (timer) => {
        if (timer >= 0) clear(timer);
      };
    },
  });
  await firstList;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(expire);
  expire();
  const app = await opening;
  try {
    const { find, button, calls } = app;
    find(".chat-provider-toggle").click();
    await until(() => button("Retry"));
    retry = true;
    button("Retry").click();
    await until(() => find('[data-provider="openai"] .is-ready'));
    assert.ok(
      calls.filter((c) => c.command === "chat_provider_list").length >= 2,
    );
    for (const resolve of pending) resolve(providerFixtures());
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(
      find('[data-provider="openai"] .is-ready'),
      "the stale list must not replace the retry",
    );
    find('[data-provider="openai"]').click();
    await until(() => find(".provider-detail"));
    find(".provider-detail .chat-primary").click();
    await until(() => app.document.body.textContent.includes("Fresh model"));
  } finally {
    app.dom.window.close();
  }
});

test("A slow OS permission prompt can finish after the warning without a second login or Retry", async () => {
  let resolveProviders, expire, started;
  const firstList = new Promise((resolve) => {
    started = resolve;
  });
  const delayed = new Promise((resolve) => {
    resolveProviders = resolve;
  });
  const opening = chatWindow({
    listProviders: () => {
      started();
      return delayed;
    },
    prepareChatWindow: (view) => {
      const schedule = view.setTimeout.bind(view);
      view.setTimeout = (callback, delay, ...args) => {
        if (delay !== 30000) return schedule(callback, delay, ...args);
        expire = () => callback(...args);
        return 2147483647;
      };
    },
  });
  await firstList;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(expire);
  expire();
  const app = await opening;
  try {
    const { find, button, calls } = app;
    find(".chat-provider-toggle").click();
    await until(() => button("Retry"));
    const providers = providerFixtures();
    providers[1] = connectedProvider("openai", "available", "Available now");
    const before = calls.filter(
      (c) => c.command === "chat_provider_list",
    ).length;
    resolveProviders(providers);
    await until(
      () => find('[data-provider="openai"] .is-ready') && !button("Retry"),
    );
    assert.equal(
      calls.filter((c) => c.command === "chat_provider_list").length,
      before,
    );
  } finally {
    app.dom.window.close();
  }
});

test("Pi role examples are separate from detected files and require deliberate model selection", async () => {
  const app = await chatWindow({
    onCommand: (command) => {
      if (command === "chat_local_sources") return { entries: [], skipped: 0 };
      throw new Error("Unexpected command " + command);
    },
  });
  try {
    await manageLibrary(app, "agents");
    app.button("Codex and OpenCode").click();
    await until(() => app.all(".agent-role-pick").length === 7);
    assert.equal(app.all(".agent-local-row").length, 0);
    assert.equal(app.find(".agent-role-examples").open, true);
    app
      .all(".agent-role-pick")
      .find((row) => row.textContent.includes("Luna Explorer"))
      .click();
    await until(() => app.find(".agent-model-hint"));
    assert.match(app.find(".agent-editor").textContent, /gpt-6-luna/);
    assert.match(app.find(".agent-editor").textContent, /high/);
    assert.equal(app.button("Save").disabled, true);
    assert.equal(app.all(".agent-editor input:checked").length, 0);
    app.button("Cancel").click();
    await until(() => app.all(".agent-role-pick").length === 7);
    app
      .all(".agent-role-pick")
      .find((row) => row.querySelector("strong").textContent === "Build")
      .click();
    await until(() => app.find(".agent-instructions"));
    assert.match(app.find(".agent-instructions").value, /supplied code/);
    assert.equal(app.button("Save").disabled, false);
    assert.equal(app.all(".agent-editor input:checked").length, 0);
    app.button("Save").click();
    await until(() => app.button("Delete · Build"));
    assert.equal(
      app.find(".agent-card-select").getAttribute("aria-pressed"),
      "false",
    );
    assert.equal(app.requests().length, 0);
    assert.equal(
      app.calls.filter((c) => c.command === "chat_local_read").length,
      0,
    );
  } finally {
    app.dom.window.close();
  }
});

function liveFixture() {
  const input = [];
  const choice = (id, label = id) => ({ id, label, description: "" });
  const catalog = {
    agent: "codex",
    model: "model-a",
    agents: [choice("codex", "Codex"), choice("role:explorer", "Explorer")],
    models: [choice("model-a", "Model A"), choice("model-b", "Model B")],
    skills: [choice("review", "Check figures")],
  };
  const hooks = {
    prepareChatWindow(win) {
      Object.defineProperty(win.navigator, "platform", { value: "MacIntel" });
    },
    onCommand(command, args) {
      if (command === "desktop_agent_status")
        return { codex: true, opencode: true };
      if (command === "desktop_agent_folder")
        return {
          key: "opaque-folder-key",
          path: "/project/demo",
          temporary: args.temporary,
        };
      if (command === "desktop_agent_connect") {
        input.push(args.onEvent);
        args.onEvent.onmessage({ type: "ready", catalog });
        return;
      }
      if (command === "desktop_agent_stop") {
        input.at(-1).onmessage({ type: "closed", reason: "stopped" });
        return;
      }
      if (command.startsWith("desktop_agent_")) return;
      throw new Error("Unexpected command " + command);
    },
  };
  return {
    hooks,
    push: (evt, index = input.length - 1) => input[index].onmessage(evt),
  };
}

async function enterDirect(app, engine = "codex") {
  const { find } = app;
  find(".direct-launch").click();
  await until(() => find(".direct-engines button"));
  find('[data-engine="' + engine + '"]').click();
  assert.equal(find(".direct-connect").disabled, true);
  find(".direct-folder-actions .chat-quiet").click();
  await until(() => !find(".direct-trust input").disabled);
  assert.equal(find(".direct-connect").disabled, true);
  find(".direct-trust input").click();
  await until(() => !find(".direct-connect").disabled);
  find(".direct-connect").click();
  await until(() => find(".direct-empty"));
}

test("Desktop agents use only native choices, keep chat drafts separate and stream while hidden", async () => {
  const fixture = liveFixture();
  const app = await chatWindow(fixture.hooks);
  try {
    const { find, field, calls, requests } = app;
    field(find(".chat-composer textarea"), "Pi only");
    await enterDirect(app);
    const connect = calls.find(
      (c) => c.command === "desktop_agent_connect",
    ).args;
    assert.equal(connect.engine, "codex");
    assert.equal(connect.trusted, true);
    assert.equal(connect.folderKey, "opaque-folder-key");
    assert.equal("path" in connect, false);
    assert.equal("token" in connect, false);
    find('[data-pick="skills"]').click();
    await until(() => find(".direct-choices button"));
    find(".direct-choices button").click();
    await until(
      () =>
        find(".direct-choices button").getAttribute("aria-pressed") === "true",
    );
    find(".direct-picker .chat-primary").click();
    await until(() => find(".direct-selected span"));
    const editor = find(".direct-composer textarea");
    field(editor, "Inspect this folder");
    await until(() => !find(".direct-send").disabled);
    find(".direct-send").click();
    await until(() => find(".direct-stop"));
    const prompt = calls.find((c) => c.command === "desktop_agent_prompt").args;
    assert.equal(prompt.sessionId, connect.sessionId);
    assert.deepEqual(JSON.parse(JSON.stringify(prompt.prompt)), {
      agent: "codex",
      model: "model-a",
      text: "Inspect this folder",
      skills: ["review"],
    });
    fixture.push({
      type: "activity",
      id: "file",
      kind: "file",
      status: "running",
      title: "Read file",
      detail: "demo.md",
    });
    fixture.push({ type: "text", text: "Partial" });
    await until(() => find(".direct-stream")?.textContent === "Partial");
    find(".direct-trace").click();
    await until(() => !find(".direct-activity li"));
    find(".direct-bar button.direct-status").click();
    await until(() => find(".direct-activity li"));
    find(".direct-bar .chat-icon").click();
    await until(() => find(".direct-panel").hidden);
    assert.equal(find(".chat-composer textarea").value, "Pi only");
    fixture.push({
      type: "permission",
      key: "pending-once",
      kind: "command",
      detail: "git status --short",
    });
    await until(() => find(".direct-launch.waiting"));
    assert.equal(find(".direct-permission"), null);
    find(".direct-launch").click();
    await until(() => !find(".direct-panel").hidden);
    find(".direct-wait button").click();
    await until(() => find(".direct-permission pre"));
    assert.equal(
      find(".direct-permission pre").textContent,
      "git status --short",
    );
    find(".direct-permission .chat-quiet").click();
    await until(() => calls.some((c) => c.command === "desktop_agent_decide"));
    const decision = calls.find(
      (c) => c.command === "desktop_agent_decide",
    ).args;
    assert.equal(decision.allow, false);
    assert.equal(decision.key, "pending-once");
    assert.equal(decision.sessionId, connect.sessionId);
    fixture.push({ type: "dismiss", key: "pending-once" });
    fixture.push({
      type: "activity",
      id: "file",
      kind: "file",
      status: "done",
      title: "Read file",
      detail: "demo.md",
    });
    fixture.push({
      type: "text",
      text: " reply ![tracker](https://never.example/x)",
    });
    fixture.push({ type: "done" });
    await until(() => find(".direct-activity.ended"));
    assert.equal(find(".direct-turn img"), null);
    assert.ok(
      find(".direct-turn .chat-prose").textContent.includes("Partial reply"),
    );
    assert.equal(find(".direct-wait"), null);
    assert.equal(requests().length, 0);
    assert.equal(app.snapshot(), null);
    assert.equal(
      calls.some((c) => c.command === "chat_history_save"),
      false,
    );
    find(".direct-bar .direct-link").click();
    await until(() => find(".direct-ended"));
    fixture.push({ type: "text", text: "stale" });
    assert.ok(!find(".direct-panel").textContent.includes("stale"));
  } finally {
    app.dom.window.close();
  }
});

test("Live session reviews model changes, allows once and stops without forwarding a draft", async () => {
  const fixture = liveFixture();
  const app = await chatWindow(fixture.hooks);
  try {
    const { find, field, calls, all } = app;
    await enterDirect(app, "opencode");
    const send = async (text) => {
      field(find(".direct-composer textarea"), text);
      await until(() => !find(".direct-send").disabled);
      find(".direct-send").click();
    };
    await send("First");
    await until(() => find(".direct-stop"));
    fixture.push({ type: "text", text: "Model A reply" });
    fixture.push({ type: "done" });
    await until(() => find(".direct-send"));
    find('[data-pick="models"]').click();
    await until(() => find(".direct-choices button"));
    all(".direct-choices button")[1].click();
    await until(() => !find(".direct-picker"));
    await send("Second");
    await until(() => find(".direct-switch"));
    assert.equal(
      calls.filter((c) => c.command === "desktop_agent_prompt").length,
      1,
    );
    find(".direct-panel .chat-sheet .chat-primary").click();
    await until(() => find(".direct-stop"));
    assert.equal(
      calls.filter((c) => c.command === "desktop_agent_prompt").at(-1).args
        .prompt.model,
      "model-b",
    );
    fixture.push({
      type: "permission",
      key: "file-once-123",
      kind: "file",
      detail: "read demo.md",
    });
    await until(() => find(".direct-wait button"));
    find(".direct-wait button").click();
    await until(() => find(".direct-permission .chat-primary"));
    find(".direct-permission .chat-primary").click();
    await until(() => calls.some((c) => c.command === "desktop_agent_decide"));
    assert.equal(
      calls.find((c) => c.command === "desktop_agent_decide").args.allow,
      true,
    );
    fixture.push({ type: "dismiss", key: "file-once-123" });
    field(find(".direct-composer textarea"), "Do not send this");
    find(".direct-stop").click();
    await until(() => find(".direct-ended"));
    assert.equal(
      calls.filter((c) => c.command === "desktop_agent_prompt").length,
      2,
    );
    assert.ok(find(".direct-activity.stopped"));
    assert.equal(
      calls.filter((c) => c.command === "desktop_agent_stop").length,
      1,
    );
  } finally {
    app.dom.window.close();
  }
});

test("Live agents keep a linked background review visible and retire withdrawn prompts", async () => {
  const fixture = liveFixture();
  const app = await chatWindow(fixture.hooks);
  try {
    const { find, field, calls } = app;
    await enterDirect(app, "opencode");
    field(find(".direct-composer textarea"), "Delegate a read");
    await until(() => !find(".direct-send").disabled);
    find(".direct-send").click();
    await until(() => find(".direct-stop"));
    fixture.push({ type: "text", text: "Started a child" });
    fixture.push({ type: "watching" });
    await until(() => find(".direct-activity.observed"));
    fixture.push({
      type: "activity",
      actor: 1,
      id: "child-command",
      kind: "command",
      status: "running",
      title: "Command",
      detail: "cat",
    });
    await until(() => find(".direct-activity li[data-actor='1']"));
    assert.match(find(".direct-activity li strong").textContent, /Subagent 1/);
    fixture.push({
      type: "permission",
      key: "revoked",
      delegated: true,
      kind: "file",
      detail: "read sample.txt",
    });
    await until(() => find(".direct-bar .needs-review"));
    find(".direct-bar .needs-review").click();
    await until(() => find(".direct-permission pre"));
    field(find(".direct-composer textarea"), "Follow up on this task");
    assert.equal(find(".direct-send").disabled, true);
    fixture.push({ type: "dismiss", key: "revoked" });
    await until(
      () => !find(".direct-permission") && !find(".direct-send").disabled,
    );
    assert.equal(
      calls.filter((c) => c.command === "desktop_agent_decide").length,
      0,
    );
    fixture.push({ type: "text", text: "\n\nReport from the main agent" });
    await until(() =>
      find(".direct-turn .chat-prose")?.textContent.includes(
        "Report from the main agent",
      ),
    );
    find(".direct-send").click();
    await until(() => find(".direct-stop"));
    assert.equal(
      calls.filter((c) => c.command === "desktop_agent_prompt").length,
      2,
    );
    find(".direct-stop").click();
    await until(() => find(".direct-ended"));
  } finally {
    app.dom.window.close();
  }
});

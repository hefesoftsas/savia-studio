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
  const artifact = await build({
    root,
    configFile: path.join(root, "vite.config.ts"),
    logLevel: "silent",
    build: { write: false },
  });
  return (Array.isArray(artifact) ? artifact[0] : artifact).output.find(
    (item) => item.type === "chunk",
  ).code;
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
    assert.equal(nav().children.length, 1);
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
    assert.equal(copied.includes(runnerServer), false);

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
    assert.equal(nav().children.length, 2);
    document.querySelector(".capture-dock .primary-action").click();
    await until(() => !capturing && nav().children.length === 1);
    assert.equal(document.querySelector(".runner-panel").hidden, false);
    recordingEnabled = true;
    dom.window.dispatchEvent(new Event("focus"));
    await until(() => nav().children.length === 2);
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

test("Runner restores only its own origin and retries inventory without replaying work", async () => {
  let online = false;
  let saved = { origin: runnerServer, token: "test-only" };
  let reads = 0;
  const mutations = [];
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

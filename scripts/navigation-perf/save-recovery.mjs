import { isDeepStrictEqual } from "node:util";

// Dedicated fixture only. The retry intentionally persists a synthetic edit.
export function assertFixtureOrigin(base) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base))
    throw new Error("Save checks require an explicit loopback HTTP port");
}

export function checkReplay(first, body, master) {
  if (
    !first?.body ||
    first.body !== body ||
    !Number.isSafeInteger(first.version) ||
    first.version !== master?._version
  )
    throw new Error("Retry changed the mutation or committed version");
}

// Executed in the isolated page after the simulated quota rejection.
// IndexedDB request success precedes commit and can still be rolled back.
export function observeRetryCommit() {
  const { add, get } = IDBObjectStore.prototype;
  const firstReads = new WeakMap();
  IDBObjectStore.prototype.get = function (key) {
    const request = get.call(this, key);
    const phase = window.__savePhases[1];
    if (
      phase &&
      this.name === "collections" &&
      key === "aa_perf_save" &&
      this.transaction.mode === "readwrite" &&
      !firstReads.has(this.transaction)
    ) {
      const timing = {
        store: "collections",
        startMs: performance.now() - phase.start,
      };
      firstReads.set(this.transaction, timing);
      request.addEventListener(
        "success",
        () => {
          timing.endMs = performance.now() - phase.start;
        },
        { once: true },
      );
    }
    return request;
  };
  IDBObjectStore.prototype.add = function (value, ...args) {
    const request = add.call(this, value, ...args);
    if (
      this.name === "outbox" &&
      value?.collection === "aa_perf_save" &&
      value.id === "perf-save-row" &&
      window.__savePhases.length === 2
    ) {
      IDBObjectStore.prototype.add = add;
      IDBObjectStore.prototype.get = get;
      const phase = window.__savePhases[1];
      phase.outboxMs = performance.now() - phase.start;
      const first = firstReads.get(this.transaction);
      if (first) phase.writeTransaction = [first];
      this.transaction.addEventListener(
        "complete",
        () => {
          phase.localCommitMs = performance.now() - phase.start;
        },
        { once: true },
      );
    }
    return request;
  };
}

// Unlike a lost response, an explicitly rejected mutation is replaced.
// Compare the write in memory and never include its body in diagnostics.
export function checkRejectedRetry(first, retry) {
  const { mutationId: oldId, ...original } = first ?? {};
  const { mutationId: newId, ...replacement } = retry ?? {};
  if (
    !oldId ||
    !newId ||
    oldId === newId ||
    !isDeepStrictEqual(original, replacement)
  )
    throw new Error("Expected the rejected edit with a new mutation ID");
}

async function retryRejectedEdit(page, rejected, waitForPush, name) {
  const first = rejected.request().postDataJSON();
  if (rejected.status() !== 422 || !first.mutationId)
    throw new Error("Missing fixture rejection");
  const dialog = page.getByRole("dialog");
  const problem = dialog.getByRole("alert").filter({
    hasText:
      /El servidor rechazó el cambio|The server rejected this change|O servidor rejeitou a alteração/,
  });
  await problem.waitFor({ timeout: 10000 });
  const button = dialog.getByRole("button", {
    name: /^(Reintentar|Retry|Tentar novamente)$/,
  });
  await button.waitFor();
  const retained = await page.evaluate(
    ({ id, name }) =>
      new Promise((resolve, reject) => {
        const tx = window.__probeDatabase.transaction(
          ["outbox", "records"],
          "readonly",
        );
        const entry = tx.objectStore("outbox").get(id);
        const row = tx
          .objectStore("records")
          .get(["aa_perf_save", "perf-save-row"]);
        tx.oncomplete = () =>
          resolve(
            entry.result?.state === "error" &&
              entry.result?.data?.name === name &&
              row.result?.document?.name === name,
          );
        tx.onabort = () => reject(new Error("Rejected edit check aborted"));
      }),
    { id: first.mutationId, name },
  );
  if (!retained) throw new Error("Rejected edit was not retained");
  await button.evaluate((el) => {
    el.addEventListener(
      "click",
      (event) => {
        const sample = () => {
          if (el.disabled || !el.isConnected)
            window.__serverRetryFeedback = performance.now() - event.timeStamp;
          else requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      },
      { once: true },
    );
  });
  const [response] = await Promise.all([
    waitForPush(),
    button.click(),
    page.waitForFunction(() => Number.isFinite(window.__serverRetryFeedback)),
  ]);
  checkRejectedRetry(first, response.request().postDataJSON());
  await problem.waitFor({ state: "detached" });
  return {
    response,
    feedback: await page.evaluate(() => window.__serverRetryFeedback),
  };
}

export async function verifySaveRecovery(
  page,
  base,
  afterReturn = false,
  { lostAck = false, serverRejection = false } = {},
  mark = () => {},
) {
  assertFixtureOrigin(base);
  mark("load");
  const scope = "/v1/studio/18/api/local-sync/";
  const url = base + "/?save-fixture=1#/studio?tenantId=18&object=aa_perf_save";
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().split("?")[0] === base + scope + "pull/aa_perf_save" && r.ok(),
    ),
    page.goto(url),
  ]);
  const row = page
    .locator(".records-table tbody button")
    .filter({ hasText: /^Performance probe \d+$/ });
  let reusedTable;
  if (afterReturn) {
    mark("return");
    await row.waitFor();
    // Use the same post-load settling window as the navigation journey.
    await page.waitForTimeout(1500);
    await page.waitForFunction(
      () =>
        document
          .querySelector(".records-table")
          ?.closest("[aria-busy]")
          ?.getAttribute("aria-busy") === "false",
    );
    await row.evaluate((button) => {
      window.__saveTable = button.closest("table");
    });
    await page.evaluate(() => {
      location.hash = "/my-day";
    });
    await page
      .locator("main main h1")
      .filter({ hasText: /^(Mi día|My day|Meu dia)$/i })
      .waitFor();
    await row.waitFor({ state: "detached" });
    await page.waitForTimeout(1500);
    await page.evaluate((hash) => {
      location.hash = hash;
    }, new URL(url).hash);
    await row.waitFor();
    reusedTable = await row.evaluate(
      (button) => button.closest("table") === window.__saveTable,
    );
  }
  mark("edit");
  await row.click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^(Editar|Edit)$/ })
    .click();
  const field = page.getByLabel("Probe name", { exact: true });
  const name = "Performance probe " + Date.now();
  await field.fill(name);
  const submit = page.locator("button.form-submit:visible");
  await submit.evaluate((el) => {
    window.__savePhases = [];
    const { add, get, put } = IDBObjectStore.prototype;
    const reads = [];
    const writes = new WeakMap();
    // Only the first attempt on this synthetic record is instrumented.
    // Keep no keys, values, database names or unrelated request traces.
    IDBObjectStore.prototype.get = function (key) {
      const phase = window.__savePhases[0];
      const request = get.call(this, key);
      if (
        !phase ||
        !(
          (["collections", "syncState"].includes(this.name) &&
            key === "aa_perf_save") ||
          (this.name === "records" &&
            Array.isArray(key) &&
            key[0] === "aa_perf_save" &&
            key[1] === "perf-save-row")
        )
      )
        return request;
      const tx = this.transaction;
      const timing = {
        store: this.name,
        startMs: performance.now() - phase.start,
      };
      if (tx.mode === "readwrite") {
        if (!writes.has(tx)) writes.set(tx, []);
        writes.get(tx).push(timing);
      } else if (reads.length < 16) reads.push(timing);
      request.addEventListener(
        "success",
        () => {
          timing.endMs = performance.now() - phase.start;
        },
        { once: true },
      );
      return request;
    };
    IDBObjectStore.prototype.put = function (value, ...args) {
      const request = put.call(this, value, ...args);
      const phase = window.__savePhases[0];
      if (
        phase &&
        this.name === "records" &&
        value?.collection === "aa_perf_save" &&
        value.id === "perf-save-row" &&
        writes.has(this.transaction)
      ) {
        const timing = {
          store: "recordPut",
          startMs: performance.now() - phase.start,
        };
        writes.get(this.transaction).push(timing);
        request.addEventListener(
          "success",
          () => {
            timing.endMs = performance.now() - phase.start;
          },
          { once: true },
        );
      }
      return request;
    };
    IDBObjectStore.prototype.add = function (value, ...args) {
      if (
        this.name === "outbox" &&
        value?.collection === "aa_perf_save" &&
        value.id === "perf-save-row"
      ) {
        const click = window.__savePhases.at(-1);
        if (click) {
          click.outboxMs = performance.now() - click.start;
          click.reads = reads;
          click.writeTransaction = writes.get(this.transaction);
        }
        IDBObjectStore.prototype.get = get;
        IDBObjectStore.prototype.put = put;
        window.__probeDatabase = this.transaction.db;
        IDBObjectStore.prototype.add = add;
        throw new DOMException(
          "Performance fixture write rejected",
          "QuotaExceededError",
        );
      }
      return add.call(this, value, ...args);
    };
    window.__saveFeedback = [];
    el.addEventListener("click", (event) => {
      const first = window.__saveFeedback.length === 0;
      const phase = {
        start: event.timeStamp,
        dispatchMs: performance.now() - event.timeStamp,
      };
      window.__savePhases.push(phase);
      const observer = new MutationObserver(() => {
        if (el.disabled) {
          phase.disabledMs = performance.now() - event.timeStamp;
          observer.disconnect();
        }
      });
      observer.observe(el, { attributes: true, attributeFilter: ["disabled"] });
      const sample = () => {
        if (
          el.disabled ||
          !el.isConnected ||
          (first &&
            document.body.innerText.includes(
              "Performance fixture write rejected",
            ))
        ) {
          observer.disconnect();
          window.__saveFeedback.push(performance.now() - event.timeStamp);
        } else requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
  });
  mark("local-rejection");
  await submit.click();
  await page
    .getByText("Performance fixture write rejected", { exact: false })
    .first()
    .waitFor();
  await page.waitForFunction(() => window.__saveFeedback.length === 1);
  if ((await field.inputValue()) !== name || !(await submit.isEnabled()))
    throw new Error("Draft recovery failed");
  mark("retry");
  await page.evaluate(observeRetryCommit);
  const push = base + scope + "push/aa_perf_save";
  let committed;
  if (lostAck || serverRejection) {
    // A validation rejection never reaches the local server. For a lost
    // acknowledgement, commit once and let background sync replay it.
    await page.route(
      (url) => url.origin + url.pathname === push,
      async (route) => {
        const request = route.request();
        if (
          request.method() !== "POST" ||
          request.postDataJSON()?.id !== "perf-save-row" ||
          request.postDataJSON()?.data?.name !== name
        )
          return route.abort();
        if (serverRejection)
          return route.fulfill({
            status: 422,
            json: { error: "Performance fixture server rejection" },
          });
        const original = await route.fetch({ maxRedirects: 0 });
        if (!original.ok()) return route.fulfill({ response: original });
        const saved = (await original.json()).data;
        if (saved?.id === "perf-save-row" && saved.name === name)
          committed = { body: request.postData(), version: saved._version };
        await route.fulfill({
          status: 503,
          json: { error: "Fixture lost acknowledgement" },
        });
      },
      { times: 1 },
    );
  }
  const waitForPush = () =>
    page.waitForResponse(
      (r) =>
        r.url().split("?")[0] === push &&
        r.request().method() === "POST" &&
        (!lostAck || r.status() !== 503),
    );
  const [initial] = await Promise.all([
    waitForPush(),
    submit.click(),
    page.waitForFunction(() => window.__saveFeedback.length === 2),
  ]);
  const { feedback, phases } = await page.evaluate(() => ({
    feedback: window.__saveFeedback,
    phases: window.__savePhases.map(
      ({
        dispatchMs,
        disabledMs,
        outboxMs,
        reads,
        writeTransaction,
        localCommitMs,
      }) => ({
        localCommitMs,
        reads,
        writeTransaction,
        dispatchMs,
        disabledMs,
        outboxMs,
      }),
    ),
  }));
  if (!Number.isFinite(phases[1]?.localCommitMs) || phases[1].localCommitMs < 0)
    throw new Error("Retry did not observe a local commit");
  if (serverRejection) mark("server-rejection");
  const recovery = serverRejection
    ? await retryRejectedEdit(page, initial, waitForPush, name)
    : undefined;
  const response = recovery?.response ?? initial;
  mark("acknowledgement");
  const master = (await response.json()).data;
  if (!response.ok() || master?.id !== "perf-save-row" || master.name !== name)
    throw new Error("Retry was not acknowledged");
  if (lostAck) checkReplay(committed, response.request().postData(), master);
  // The HTTP response can precede the IndexedDB acknowledgement transaction.
  // Wait for its commit before reloading, or a pending overlay can look saved.
  mark("outbox");
  const mutationId = response.request().postDataJSON()?.mutationId;
  if (!mutationId) throw new Error("Missing probe mutation ID");
  await page.waitForFunction(
    (ids) =>
      new Promise((resolve, reject) => {
        const tx = window.__probeDatabase.transaction("outbox", "readonly");
        const entries = ids.map((id) => tx.objectStore("outbox").get(id));
        tx.oncomplete = () =>
          resolve(entries.every((entry) => entry.result === undefined));
        tx.onabort = () => reject(new Error("Outbox check aborted"));
      }),
    recovery
      ? [initial.request().postDataJSON().mutationId, mutationId]
      : [mutationId],
    { polling: 100, timeout: 10000 },
  );
  mark("reload");
  await page.reload();
  await page
    .locator(".records-table tbody")
    .getByText(name, { exact: true })
    .first()
    .waitFor();
  return {
    rejectedFeedbackMs: feedback[0],
    retryFeedbackMs: feedback[1],
    phases,
    ...(lostAck ? { replayConfirmed: true } : {}),
    ...(recovery
      ? {
          serverRetryFeedbackMs: recovery.feedback,
          rejectedEditRetained: true,
          replacementConfirmed: true,
        }
      : {}),
    reusedTable,
    draftRetained: true,
    acknowledged: true,
    outboxCleared: true,
    visibleAfterReload: true,
  };
}

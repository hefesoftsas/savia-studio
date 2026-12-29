import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const portable = (path) => path.split(sep).join("/");
const sourceFile = (path) =>
  /\.(?:[cm]?[jt]sx?)$/.test(path) &&
  !/\.d\.[cm]?ts$|\.(?:test|spec)\./.test(path) &&
  !/(?:^|\/)(?:test|tests|__tests__|generated)(?:\/|$)/.test(path);

// Bun emits DA records for instrumented lines. Keep those exact line numbers;
// unimported files have no Bun line map and cannot enter the denominator.
export function parseLcov(text, { root, project }) {
  const files = {};
  let record;
  let records = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith("TN:")) continue;
    if (line.startsWith("SF:")) {
      if (record) throw new Error("LCOV record missing end_of_record");
      const source = line.slice(3);
      if (!source) throw new Error("Empty LCOV source path");
      const absolute = isAbsolute(source)
        ? source
        : resolve(root, project, source);
      const path = portable(relative(root, absolute));
      const prefix = project + "/src/";
      record = {
        path,
        included:
          path.startsWith(prefix) && sourceFile(path.slice(prefix.length)),
        lines: {},
      };
      continue;
    }
    if (line === "end_of_record") {
      if (!record || record.total === undefined || record.covered === undefined)
        throw new Error("Incomplete LCOV record");
      const lines = Object.values(record.lines);
      if (
        record.total !== lines.length ||
        record.covered !== lines.filter((n) => n > 0).length
      )
        throw new Error(`Inconsistent LCOV line totals: ${record.path}`);
      if (record.included) addFile(files, record.path, record.lines);
      record = undefined;
      records++;
      continue;
    }
    if (!record) throw new Error(`Unexpected LCOV line: ${line.slice(0, 80)}`);
    if (line.startsWith("DA:")) {
      const match = /^DA:([1-9]\d*),(\d+)(?:,[^,]+)?$/.exec(line);
      if (!match || Object.hasOwn(record.lines, match[1]))
        throw new Error(`Invalid LCOV line: ${line}`);
      record.lines[match[1]] = Number(match[2]);
    } else if (line.startsWith("LF:") || line.startsWith("LH:")) {
      const match = /^(LF|LH):(\d+)$/.exec(line);
      if (!match) throw new Error(`Invalid LCOV total: ${line}`);
      const key = match[1] === "LF" ? "total" : "covered";
      if (record[key] !== undefined || !Number.isSafeInteger(Number(match[2])))
        throw new Error(`Invalid LCOV total: ${line}`);
      record[key] = Number(match[2]);
    } else if (!/^(?:FN|FNDA|FNF|FNH|BRDA|BRF|BRH):/.test(line)) {
      throw new Error(`Unexpected LCOV line: ${line.slice(0, 80)}`);
    }
  }
  if (record || !records) throw new Error("Empty or truncated LCOV report");
  return { version: 1, files };
}

function addFile(files, path, lines) {
  const target = (files[path] ??= { lines: {} }).lines;
  for (const [line, hits] of Object.entries(lines)) {
    const total = (target[line] ?? 0) + hits;
    if (!Number.isSafeInteger(total))
      throw new Error(`Invalid coverage count: ${path}:${line}`);
    target[line] = total;
  }
}

export function mergeCoverage(reports) {
  const files = {};
  for (const report of reports) {
    if (
      report?.version !== 1 ||
      !report.files ||
      typeof report.files !== "object" ||
      Array.isArray(report.files)
    )
      throw new Error("Invalid line coverage report");
    for (const [path, file] of Object.entries(report.files)) {
      if (
        !path ||
        path.startsWith("/") ||
        path.includes("\\") ||
        path.split("/").includes("..") ||
        !sourceFile(path) ||
        !file?.lines ||
        typeof file.lines !== "object" ||
        Array.isArray(file.lines)
      )
        throw new Error(`Invalid coverage file: ${path}`);
      for (const [line, hits] of Object.entries(file.lines))
        if (
          !/^[1-9]\d*$/.test(line) ||
          !Number.isSafeInteger(Number(line)) ||
          !Number.isSafeInteger(hits) ||
          hits < 0
        )
          throw new Error(`Invalid coverage line: ${path}:${line}`);
      addFile(files, path, file.lines);
    }
  }
  return { version: 1, files };
}

export function lineSummary(report) {
  let total = 0;
  let covered = 0;
  for (const file of Object.values(report.files)) {
    const hits = Object.values(file.lines);
    total += hits.length;
    covered += hits.filter((n) => n > 0).length;
  }
  return {
    total,
    covered,
    pct: total ? Math.round((covered / total) * 10000) / 100 : null,
  };
}

export function lcovFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return lcovFiles(path);
      return entry.isFile() && entry.name === "lcov.info" ? [path] : [];
    })
    .sort();
}

export function sourceInventory(root, projects) {
  const files = [];
  function visit(directory) {
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (
          !["test", "tests", "__tests__", "generated", "node_modules"].includes(
            entry.name,
          )
        )
          visit(path);
      } else if (entry.isFile()) {
        const name = portable(relative(root, path));
        if (sourceFile(name)) files.push(name);
      }
    }
  }
  for (const { path } of projects) visit(join(root, path, "src"));
  return files.sort();
}

const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );
const percent = (summary) =>
  summary.pct === null ? "unmeasured" : `${summary.pct}%`;
const page = (title, body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(title)}</title><style>body{font:15px system-ui;margin:2rem;color:#202124}a{color:#1458a0}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:.35rem;border-bottom:1px solid #ddd}pre{line-height:1.45;overflow:auto}.hit{background:#d9f3dd}.miss{background:#fbdcdc}.line{display:block;white-space:pre}.num{display:inline-block;width:5em;text-align:right;padding-right:1em;color:#555;user-select:none}</style></head><body>${body}</body></html>\n`;

export function writeReports(output, root, report, inventory) {
  mkdirSync(output, { recursive: true });
  const summary = { total: { lines: lineSummary(report) } };
  const records = [];
  const rows = [];
  for (const path of Object.keys(report.files).sort()) {
    const file = report.files[path];
    const stats = lineSummary({ files: { [path]: file } });
    summary[path] = { lines: stats };
    const lines = Object.entries(file.lines).sort(
      ([a], [b]) => Number(a) - Number(b),
    );
    records.push(
      [
        "TN:",
        `SF:${path}`,
        ...lines.map(([line, hits]) => `DA:${line},${hits}`),
        `LF:${stats.total}`,
        `LH:${stats.covered}`,
        "end_of_record",
      ].join("\n"),
    );
    const target = `files/${path}.html`;
    const destination = join(output, target);
    mkdirSync(dirname(destination), { recursive: true });
    const source = readFileSync(join(root, path), "utf8").split(/\r?\n/);
    const content = source
      .map((line, index) => {
        const hits = file.lines[index + 1];
        const cls = hits === undefined ? "" : hits > 0 ? " hit" : " miss";
        return `<span class="line${cls}"><span class="num">${index + 1}</span>${escape(line)}</span>`;
      })
      .join("");
    writeFileSync(
      destination,
      page(
        path,
        `<p><a href="${"../".repeat(target.split("/").length - 1)}index.html">Coverage index</a></p><h1>${escape(path)}</h1><p>${percent(stats)} of instrumented lines</p><pre>${content}</pre>`,
      ),
    );
    rows.push(
      `<tr><td><a href="${escape(target)}">${escape(path)}</a></td><td>${stats.covered}/${stats.total}</td><td>${percent(stats)}</td></tr>`,
    );
  }
  const unmeasured = inventory.filter(
    (path) => !Object.hasOwn(report.files, path),
  );
  writeFileSync(
    join(output, "lcov.info"),
    records.length ? records.join("\n") + "\n" : "",
  );
  writeFileSync(
    join(output, "coverage-summary.json"),
    JSON.stringify(summary, null, 2) + "\n",
  );
  return { summary, rows, unmeasured };
}

export function writeIndex(output, { summary, rows, unmeasured }, issues) {
  const body =
    `<h1>Test coverage</h1><p>${issues.length ? "INCOMPLETE / FAILED. Results are diagnostic." : "All expected runs completed."}</p>` +
    `<p>Instrumented lines: ${summary.total.lines.covered}/${summary.total.lines.total} (${percent(summary.total.lines)}). ${unmeasured.length} source files unmeasured.</p>` +
    `<table><thead><tr><th>File</th><th>Lines</th><th>Coverage</th></tr></thead><tbody>${rows.join("")}</tbody></table>` +
    `<details><summary>Unmeasured source files</summary><ul>${unmeasured.map((path) => `<li>${escape(path)}</li>`).join("")}</ul></details>` +
    (issues.length
      ? `<h2>Incomplete runs</h2><ul>${issues.map((issue) => `<li>${escape(issue)}</li>`).join("")}</ul>`
      : "");
  writeFileSync(join(output, "index.html"), page("Test coverage", body));
}

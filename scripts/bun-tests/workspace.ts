import { resolve } from "node:path";
import { availableParallelism } from "node:os";
import { workspaces } from "../../package.json";

const root = resolve(import.meta.dir, "../..");
const dedicated = new Set(["@savia/admin", "@savia/api"]);
if (process.argv.includes("--core")) dedicated.add("@savia/studio-server");

const projects = [];
for (const glob of workspaces) {
  for await (const file of new Bun.Glob(glob + "/package.json").scan(root)) {
    const { name, scripts } = await Bun.file(resolve(root, file)).json();
    if (
      scripts?.test &&
      !dedicated.has(name) &&
      !/^@savia\/flows(?:-|$)/.test(name)
    ) {
      projects.push({ name, dir: resolve(root, file, "..") });
    }
  }
}
if (!projects.length) throw new Error("No workspace test projects found");

// Start the slow integrations first and cap concurrent workerd instances.
const priority = [
  "@savia/studio-server",
  "@savia/request",
  "@savia/self-hosted",
  "@savia/auth",
  "@savia/companion",
];
const rank = (name: string) =>
  priority.includes(name) ? priority.indexOf(name) : priority.length;
projects.sort(
  (a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name),
);
const failures = [];
const workers = Math.min(3, availableParallelism());
await Promise.all(
  Array.from({ length: workers }, async () => {
    for (let project; (project = projects.shift());) {
      const started = performance.now();
      const child = Bun.spawn([process.execPath, "run", "test"], {
        cwd: project.dir,
        stdout: "inherit",
        stderr: "inherit",
      });
      const status = await child.exited;
      const duration = ((performance.now() - started) / 1000).toFixed(1);
      console.log(
        `${project.name}: ${status === 0 ? "passed" : "failed"} in ${duration}s`,
      );
      if (status !== 0) failures.push(project.name);
    }
  }),
);
if (failures.length)
  throw new Error(`Failed workspaces: ${failures.join(", ")}`);

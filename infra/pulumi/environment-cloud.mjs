import { createRuntimeCloudClient } from "./runtime-cloud.mjs";
import { listR2Buckets } from "./branch-preview-resources.mjs";
import { resourcePolicy } from "./environments.mjs";
import { assertAccountId } from "./naming.mjs";
export async function listEnvironmentCloudResources({
  accountId,
  env = process.env,
  makeClient = createRuntimeCloudClient,
  buckets = () => listR2Buckets({ accountId, token: env.CLOUDFLARE_API_TOKEN }),
}) {
  assertAccountId(accountId);
  const preview = env.SAVIA_DEPLOY_ENVIRONMENT === "preview",
    readConcurrency = preview ? 8 : 1;
  const base = makeClient(
    { accountId, workers: [], environment: "inventory" },
    { env, readConcurrency },
  );
  const [native, d1, r2, kv, queues, vectorize] = await Promise.all([
    base.list("/workers/workers"),
    base.list("/d1/database"),
    buckets(),
    base.list("/storage/kv/namespaces"),
    base.list("/queues"),
    base.list("/vectorize/v2/indexes"),
  ]);
  const workers = native
    .filter((row) => /^savia(?:-|$)/.test(row.name))
    .map((row) => ({ name: row.name, cloudId: row.id }));
  const nonPreviewPolicies = preview
    ? ["production", "shared", "management"].map((id) => resourcePolicy(id))
    : [];
  const isOtherEnvironmentWorker = (worker) =>
    preview &&
    nonPreviewPolicies.some((policy) =>
      policy.matches({ kind: "worker", name: worker.name }),
    );
  const inspectedWorkers = preview
    ? workers.filter((worker) => !isOtherEnvironmentWorker(worker))
    : workers;
  const otherEnvironmentWorkers = preview
    ? workers.filter((worker) => isOtherEnvironmentWorker(worker))
    : [];
  const client = makeClient(
    { accountId, workers: inspectedWorkers, environment: "inventory" },
    { env, readConcurrency },
  );
  const [snapshot, routes] = await Promise.all([
    client.readSnapshot({
      allowUndeployed: true,
      ...(preview
        ? { includeDependencies: true, observeFlowsPolicy: false }
        : {}),
    }),
    client.readRoutes(),
  ]);
  const previewDependencies = new Map();
  if (preview) {
    if (
      !Array.isArray(snapshot.workerDependencies) ||
      snapshot.workerDependencies.length !== inspectedWorkers.length
    )
      throw new Error("Preview Worker dependencies are unavailable");
    for (const row of snapshot.workerDependencies) {
      if (
        !inspectedWorkers.some((worker) => worker.name === row?.name) ||
        previewDependencies.has(row.name) ||
        !Array.isArray(row.dependencies) ||
        row.dependencies.some((name) => typeof name !== "string") ||
        new Set(row.dependencies).size !== row.dependencies.length
      )
        throw new Error("Preview Worker dependencies are invalid");
      previewDependencies.set(row.name, row.dependencies);
    }
  }
  const rows = [];
  for (const worker of inspectedWorkers) {
    let dependencies;
    if (preview) dependencies = previewDependencies.get(worker.name);
    else {
      const settings = snapshot.undeployedWorkerNames?.includes(worker.name)
        ? { bindings: [] }
        : await client.api(`/workers/scripts/${worker.name}/settings`);
      dependencies = [
        ...new Set(
          (settings.bindings ?? []).flatMap((binding) =>
            binding.type === "service"
              ? [binding.service]
              : binding.type === "durable_object_namespace" &&
                  binding.script_name &&
                  binding.script_name !== worker.name
                ? [binding.script_name]
                : [],
          ),
        ),
      ].sort();
    }
    rows.push({
      kind: "worker",
      ...worker,
      accountId,
      versionId:
        snapshot.workerVersions.find((row) => row.name === worker.name)
          ?.versionId ?? undefined,
      hasOpaqueSecrets: snapshot.secretWorkerNames.includes(worker.name),
      dependencies,
    });
  }
  rows.push(
    ...otherEnvironmentWorkers.map((worker) => ({
      kind: "worker",
      ...worker,
      accountId,
    })),
    ...snapshot.namespaceIds.map((row) => ({
      kind: "durableObject",
      name: `${row.workerName}_${row.className}`,
      cloudId: row.namespaceId,
      parentWorker: row.workerName,
      accountId,
    })),
    ...snapshot.attachments.map((row) => ({ ...row, accountId })),
    ...routes.map((row) => ({ ...row, accountId })),
    ...d1.map((row) => ({
      kind: "d1",
      name: row.name,
      cloudId: row.uuid ?? row.id,
      accountId,
    })),
    ...r2.map((row) => ({
      kind: "r2",
      name: row.name,
      cloudId: row.name,
      accountId,
    })),
    ...kv.map((row) => ({
      kind: "kv",
      name: row.title,
      cloudId: row.id,
      accountId,
    })),
    ...queues.map((row) => ({
      kind: "queue",
      name: row.queue_name ?? row.name,
      cloudId: row.queue_id ?? row.id,
      accountId,
    })),
    ...vectorize.map((row) => ({
      kind: "vectorize",
      name: row.name,
      cloudId: row.name,
      accountId,
    })),
  );
  return rows;
}

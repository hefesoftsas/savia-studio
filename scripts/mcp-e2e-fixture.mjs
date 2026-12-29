export function isolateCompose(base, project, appPort, storagePort) {
  const overrides = fixtureConfig(project, appPort, storagePort);
  const isolated = structuredClone(base);
  isolated.name = project;
  for (const [name, override] of Object.entries(overrides.services))
    if (isolated.services[name])
      Object.assign(isolated.services[name], override);
  // Exercise the private recording catalog against disposable local storage.
  // Listing existing sessions needs no inference service or API key.
  const savia = isolated.services.savia;
  if (savia)
    savia.environment = { ...savia.environment, COMPANION_ENABLED: "true" };
  // A cold container can spend minutes on module loading,
  // migrations and the first sign-in. Keep probing the real /health endpoint
  // during that time so a ready instance can start the test immediately.
  const health = isolated.services.savia?.healthcheck;
  if (health?.test) health.start_period = "5m";
  for (const resource of [
    ...Object.values(isolated.volumes ?? {}),
    ...Object.values(isolated.networks ?? {}),
  ]) {
    if (resource.external)
      throw new Error(
        "External resources are forbidden in disposable fixtures",
      );
    delete resource.name;
  }
  return isolated;
}

export function fixtureConfig(project, appPort, storagePort) {
  if (!/^savia-mcp-e2e-[a-z0-9]+$/.test(project))
    throw new Error("Only disposable MCP E2E projects are allowed");
  if (
    [appPort, storagePort].some(
      (p) => !Number.isInteger(p) || p < 1024 || p > 65535,
    ) ||
    appPort === storagePort
  )
    throw new Error("Distinct unprivileged ports are required");
  const image = `${project}:local`;
  return {
    services: {
      savia: { image, ports: [`127.0.0.1:${appPort}:8080`], restart: "no" },
      storage: { ports: [`127.0.0.1:${storagePort}:8333`], restart: "no" },
      "storage-init": { image },
      "storage-config": { image },
      "db-bridge": { image },
      postgres: { ports: [], restart: "no" },
    },
  };
}

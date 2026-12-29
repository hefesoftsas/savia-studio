// Flows tests can load modules with optional native dependencies. Fail on use
// instead of silently emulating a sandbox, image library or external service.
module.exports = new Proxy(
  {},
  {
    get: (_, name) =>
      function unavailable() {
        throw new Error(
          `Optional dependency method ${String(name)} is unavailable in Flows unit tests`,
        );
      },
  },
);

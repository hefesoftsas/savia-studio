// This limits catalogue work on a request, never authorizes a tool. The final
// tool ID must still match the server allowlist, version and caller's grants.
export function catalogSources(allowed?: ReadonlySet<string>) {
  const ids = allowed && [...allowed];
  const needs = (pattern: RegExp) => !ids || ids.some((id) => pattern.test(id));
  const plugins = ids && new Set<string>();
  if (ids && plugins) {
    for (const id of ids) {
      const plugin =
        /^(?:plugin|solution|template|public|personal|plugin-record|plugin-info):([a-z][a-z0-9.-]{0,99})(?:\/[^:]+)?:/.exec(
          id,
        )?.[1];
      if (plugin) plugins.add(plugin);
    }
  }
  return {
    plugins,
    studio: needs(/^(?:[A-Z]+ \/v1\/studio\/|plugin-(?:record|info):)/),
    pluginRecords: needs(/^plugin-(?:record|info):/),
    pluginInfo: needs(/^plugin-info:/),
    core: needs(/^(?:personal:|[A-Z]+ \/(?:v1\/(?!studio\/)|api\/tenants\/))/),
    forms: needs(/^(?:POST|DELETE) \/v1\/public-forms\//),
    employees: needs(/^(?:employee:|GET \/api\/assistant\/mcp\/employees$)/),
    publicCore: needs(/^public:(?:form|quotes):/),
    anonymous: needs(/^(?:template|public):/),
    solutions: needs(/^(?:solution|plugin-info):/),
  };
}

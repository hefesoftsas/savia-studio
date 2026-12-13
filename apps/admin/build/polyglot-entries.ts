import type { Plugin } from "vite";

// The Admin browser target already uses Object.entries throughout. Polyglot
// enumerates phrase maps and never calls the polyfill's shim or helper APIs.
export function nativePolyglotEntries(): Plugin {
  return {
    name: "savia-native-polyglot-entries",
    enforce: "pre",
    apply: "build",
    transform(code, id) {
      if (
        !id
          .replaceAll("\\", "/")
          .endsWith("/node_modules/node-polyglot/index.js")
      )
        return null;
      const binding = "var entries = require('object.entries');";
      if (!code.includes(binding) || /\bentries\s*(?:\.|\[)/.test(code))
        return null;
      return code.replace(binding, "var entries = Object.entries;");
    },
  };
}

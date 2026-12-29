import { plugin } from "bun";
import { pluginIdeRuntimePlugin } from "../../apps/admin/build/plugin-ide-runtime";

// The compiler tests import the exact same generated bundles as the browser.
const runtime = pluginIdeRuntimePlugin();
plugin({
  name: "savia-plugin-ide",
  setup(build) {
    const namespace = "savia-plugin-bundles";
    build.onResolve({ filter: /^virtual:savia-plugin-ide-/ }, ({ path }) => ({
      path,
      namespace,
    }));
    build.onLoad({ filter: /.*/, namespace }, async ({ path }) => {
      if (typeof runtime.load !== "function")
        throw new Error("Missing IDE bundle loader");
      const contents = await Reflect.apply(runtime.load, runtime, [
        "\0" + path,
      ]);
      if (typeof contents !== "string")
        throw new Error(`Unknown IDE bundle: ${path}`);
      return { contents, loader: "js" };
    });
  },
});

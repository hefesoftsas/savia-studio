import api from "../../apps/api/src/index";
import {
  runCompanionSessionJobs,
  type RuntimeEnvironment,
} from "../../apps/api/src/runtime";
import { authorizeLocalDevelopment, handlePluginDevelopment } from "./handler";
export { RealtimeHub, WhatsappDispatcher } from "../../apps/api/src/index";

// Generated local runtime only. Production continues to use apps/api/src/index.ts.
export default {
  ...api,
  async fetch(
    request: Request,
    env: RuntimeEnvironment & { SAVIA_PLUGIN_DEV_KEY?: string },
    context: ExecutionContext,
  ) {
    const { pathname } = new URL(request.url);
    if (
      pathname === "/__dev/companion/scheduled" &&
      request.method === "POST"
    ) {
      const denied = authorizeLocalDevelopment(
        request,
        env.SAVIA_PLUGIN_DEV_KEY,
      );
      if (denied) return denied;
      await runCompanionSessionJobs(env);
      return new Response(null, { status: 204 });
    }
    if (pathname.startsWith("/__dev/plugins/"))
      return handlePluginDevelopment(request, env);
    return api.fetch(request, env, context);
  },
};

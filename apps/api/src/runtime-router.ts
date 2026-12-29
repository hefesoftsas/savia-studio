import { publicAuthUrls, type PublicAuthUrls } from "./public-origin";
import type { RuntimeEnvironment, RuntimeOverrides } from "./runtime";

type RouterEntry<T> = {
  origin: string;
  bindings: [string, unknown][];
  router: T;
};

function sameBindings(
  environment: Record<string, unknown>,
  bindings: [string, unknown][],
): boolean {
  return (
    Reflect.ownKeys(environment).length === bindings.length &&
    bindings.every(
      ([name, value]) =>
        Object.hasOwn(environment, name) && Object.is(environment[name], value),
    )
  );
}

function plainRecord(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Keep at most one fully built route table per Worker environment.
 * Never retain a request, execution context, tenant, response or in-flight
 * construction promise. A concurrent cold start may build its own table.
 */
export function createRuntimeRouter<T>(
  build: (
    environment: RuntimeEnvironment,
    overrides: RuntimeOverrides,
    urls: PublicAuthUrls,
  ) => Promise<T>,
) {
  const tables = new WeakMap<RuntimeEnvironment, RouterEntry<T>>();

  return async (
    requestUrl: string,
    environment: RuntimeEnvironment,
    overrides: RuntimeOverrides,
  ): Promise<T> => {
    const explicitOrigin = environment.SAVIA_PUBLIC_ORIGIN;
    // Embedders can supply request-specific gateways, signers and test doubles.
    if (
      !plainRecord(overrides) ||
      Reflect.ownKeys(overrides).length ||
      !plainRecord(environment)
    ) {
      return build(
        environment,
        overrides,
        publicAuthUrls(requestUrl, explicitOrigin),
      );
    }

    // An explicit public origin also fixes the personal API key deployment ID.
    // Without one, publicAuthUrls derives both from the request origin.
    const origin = explicitOrigin ?? new URL(requestUrl).origin;
    const previous = tables.get(environment);
    if (
      previous?.origin === origin &&
      sameBindings(environment, previous.bindings)
    ) {
      return previous.router;
    }

    // Rotate bindings by identity, never by serializing their values. Take a
    // shallow snapshot so a slow registration cannot mix two configurations.
    const bindings = Object.entries(environment);
    const urls = publicAuthUrls(requestUrl, explicitOrigin);
    if (!sameBindings(environment, bindings)) {
      return build(environment, overrides, urls);
    }
    const snapshot = Object.fromEntries(bindings) as RuntimeEnvironment;
    const router = await build(snapshot, {}, urls);
    if (sameBindings(environment, bindings)) {
      tables.set(environment, { origin, bindings, router });
    }
    return router;
  };
}

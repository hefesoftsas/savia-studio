import { lazy, useEffect, useState, type ComponentType } from "react";

// Keep one code request per page. A completed preload can render on the
// first commit, without suspending for a new dynamic import promise.
export function preloadablePage<P extends object>(
  importer: () => Promise<{ default: ComponentType<P> }>,
) {
  let loaded: ComponentType<P> | undefined;
  let request: ReturnType<typeof importer> | undefined;
  function preload() {
    return (request ??= importer().then(
      (module) => {
        loaded = module.default;
        return module;
      },
      (error: unknown) => {
        request = undefined;
        throw error;
      },
    ));
  }

  const LazyPage = lazy(preload);
  function Page(props: P) {
    // Preserve the same component type throughout a cold mount.
    const [Component] = useState(() => loaded ?? LazyPage);
    return <Component {...props} />;
  }
  // A nested Suspense boundary may delay showing an already downloaded
  // panel. Keep the placeholder local and commit as soon as its import resolves.
  function withLoading(Loading: ComponentType) {
    return function Panel(props: P) {
      const [Component, setComponent] = useState(() => loaded);
      const [failure, setFailure] = useState<{ error: unknown }>();
      useEffect(() => {
        if (Component) return;
        let active = true;
        void preload().then(
          (module) => {
            if (active) setComponent(() => module.default);
          },
          (error: unknown) => {
            if (active) setFailure({ error });
          },
        );
        return () => {
          active = false;
        };
      }, [Component]);
      if (failure) throw failure.error;
      return Component ? <Component {...props} /> : <Loading />;
    };
  }

  return Object.assign(Page, { preload, withLoading });
}

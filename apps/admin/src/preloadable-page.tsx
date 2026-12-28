import {
  lazy,
  Suspense,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";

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
  function useLoadedPage() {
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
    return Component;
  }
  function withPlaceholder(placeholder: (props: P) => ReactNode) {
    return function Panel(props: P) {
      const Component = useLoadedPage();
      return Component ? <Component {...props} /> : placeholder(props);
    };
  }
  // Keep the same accessible fallback for the route import and any lazy
  // descendants. The page receives only its own typed props.
  function Route({
    fallback,
    pageProps,
  }: {
    fallback: ReactNode;
    pageProps: P;
  }) {
    const Component = useLoadedPage();
    return (
      <Suspense fallback={fallback}>
        {Component ? <Component {...pageProps} /> : fallback}
      </Suspense>
    );
  }

  function withLoading(Loading: ComponentType) {
    return withPlaceholder(() => <Loading />);
  }

  return Object.assign(Page, { preload, withLoading, withPlaceholder, Route });
}

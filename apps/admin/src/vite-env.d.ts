/// <reference types="vite/client" />

declare module "virtual:savia-react-runtime" {
  const runtime: string;
  export default runtime;
}
declare module "virtual:savia-plugin-ide-runtime" {
  const runtime: string;
  export default runtime;
}

declare module "virtual:savia-plugin-ide-vendor/*" {
  const bundle: string;
  export default bundle;
}

declare module "virtual:savia-workspace-modules" {
  export const catalog: Record<
    "pages" | "bookings" | "companion-recordings" | "my-day" | "office-suite",
    {
      id: string;
      version: string;
      path: string;
      routes: Record<string, string>;
      icon: string;
      access: "landing" | "workspace" | "selection";
      resource?: string;
      sidebar?: string;
    }
  >;
  export const dependencies: Record<string, () => Promise<unknown>>;
  export const bundled: Record<string, () => Promise<Record<string, unknown>>>;
  export const tests: Record<
    string,
    () => Promise<{
      manifest: unknown;
      createModule: (get: (name: string) => unknown) => Record<string, unknown>;
    }>
  >;
}

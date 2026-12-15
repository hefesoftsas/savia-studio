export function localStudioWorkspaceEnabled(): boolean {
  return (
    import.meta.env.DEV &&
    import.meta.env.VITE_SAVIA_LOCAL_STUDIO_WORKSPACE === "1" &&
    typeof location !== "undefined" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)
  );
}

export function localStudioWorkspaceEnabled(): boolean {
  if (
    import.meta.env.VITE_SAVIA_LOCAL_STUDIO_WORKSPACE !== "1" ||
    typeof location === "undefined"
  )
    return false;
  if (
    import.meta.env.DEV &&
    ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)
  )
    return true;
  // Self-hosted builds opt in to exact HTTPS origins only.
  const allowed = import.meta.env.VITE_SAVIA_LOCAL_STUDIO_ORIGINS ?? "";
  return (
    location.protocol === "https:" &&
    allowed
      .split(",")
      .some((origin: string) => origin.trim() === location.origin)
  );
}

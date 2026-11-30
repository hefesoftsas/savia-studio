export function writeMayHaveCommitted(error: unknown): boolean {
  const status = (error as { status?: unknown } | null | undefined)?.status;
  // An interrupted response can follow a committed write.
  return (
    typeof status !== "number" ||
    status < 400 ||
    status >= 500 ||
    status === 408
  );
}

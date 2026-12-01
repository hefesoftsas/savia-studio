export function isUniqueConstraint(error: unknown): boolean {
  let current = error;
  while (current instanceof Error) {
    if (/unique constraint/i.test(current.message)) return true;
    current = current.cause;
  }
  return false;
}

export function isForeignKeyConstraint(error: unknown): boolean {
  let current = error;
  while (current instanceof Error) {
    if (/foreign key constraint/i.test(current.message)) return true;
    current = current.cause;
  }
  return false;
}

export function isDefiniteBatchRollback(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const code = String(Reflect.get(current, "code") ?? "").toUpperCase();
    const message = String(Reflect.get(current, "message") ?? current);
    const sqliteErrcode = Number(Reflect.get(current, "errcode"));
    if (
      code.startsWith("SQLITE_CONSTRAINT") ||
      /^23[A-Z0-9]{3}$/.test(code) ||
      ["40001", "40P01"].includes(code) ||
      (Number.isInteger(sqliteErrcode) && (sqliteErrcode & 0xff) === 19) ||
      /(?:^|: )SQLITE_CONSTRAINT(?:_[A-Z]+)*(?=\s|$)/.test(message)
    )
      return true;
    current = Reflect.get(current, "cause");
  }
  return false;
}

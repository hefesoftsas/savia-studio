export function recordsCsvFilename(
  objectName: string,
  date = new Date(),
): string {
  return `${objectName}-registros-${date.toISOString().slice(0, 10)}.csv`;
}

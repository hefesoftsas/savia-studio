export function resetRecordListViewport(
  previousContext: string,
  currentContext: string,
  viewport: HTMLDivElement | null,
): void {
  if (
    previousContext === currentContext ||
    !viewport ||
    viewport.scrollTop === 0
  )
    return;
  viewport.scrollTop = 0;
  viewport.dispatchEvent(new Event("scroll"));
}

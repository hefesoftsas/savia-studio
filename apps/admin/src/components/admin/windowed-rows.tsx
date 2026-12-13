import { useVirtualizer, defaultRangeExtractor } from "@tanstack/react-virtual";
import {
  useRef,
  useState,
  type ComponentProps,
  Fragment,
  type ReactNode,
} from "react";
import type { Identifier, RaRecord } from "ra-core";
import { TableBody } from "@/components/ui/table";

export default function WindowedRows({
  data,
  cells,
  rowOffset,
  renderRow,
}: {
  data: RaRecord[];
  cells: number;
  rowOffset: number;
  renderRow: (
    index: number,
    props: ComponentProps<"tr"> & { "data-index": number },
  ) => ReactNode;
}) {
  const [focusedId, setFocusedId] = useState<Identifier | null>(null);
  const focused =
    focusedId === null
      ? -1
      : data.findIndex((record) => record.id === focusedId);
  // The body ref is attached before the virtualizer's layout effect, even
  // when the parent viewport and its rows mount in the same commit.
  const body = useRef<HTMLTableSectionElement>(null);
  const virtualizer = useVirtualizer({
    count: data.length,
    getScrollElement: () =>
      body.current?.closest<HTMLDivElement>('[data-slot="table-container"]') ??
      null,
    estimateSize: () => 40,
    getItemKey: (index) => data[index].id,
    overscan: 6,
    initialRect: { width: 800, height: 480 },
    rangeExtractor: (range) =>
      [
        ...new Set([
          ...defaultRangeExtractor(range),
          ...(focused >= 0 && focused < data.length ? [focused] : []),
        ]),
      ].sort((a, b) => a - b),
  });
  const items = virtualizer.getVirtualItems();
  // Native table rows retain column alignment and accessibility. Spacer rows
  // represent unmounted rows; measured heights support wrapped cell content.
  let end = 0;
  return (
    <TableBody ref={body}>
      {items.map((item) => {
        const record = data[item.index];
        const gap = Math.max(0, item.start - end);
        end = item.end;
        return (
          <Fragment key={record.id}>
            {gap > 0 && (
              <tr aria-hidden="true">
                <td
                  colSpan={cells}
                  style={{ height: gap, padding: 0, border: 0 }}
                />
              </tr>
            )}
            {renderRow(item.index, {
              tabIndex: 0,
              ref: virtualizer.measureElement,
              "data-index": item.index,
              "aria-rowindex": rowOffset + item.index + 2,
              onFocusCapture: () => setFocusedId(record.id),
              onBlurCapture: (event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node))
                  setFocusedId(null);
              },
            })}
          </Fragment>
        );
      })}
      {virtualizer.getTotalSize() > end && (
        <tr aria-hidden="true">
          <td
            colSpan={cells}
            style={{
              height: virtualizer.getTotalSize() - end,
              padding: 0,
              border: 0,
            }}
          />
        </tr>
      )}
    </TableBody>
  );
}

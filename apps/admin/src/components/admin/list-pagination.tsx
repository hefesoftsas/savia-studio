import { memo, type RefObject } from "react";
import { useMessages } from "@/i18n/core";
import { paginationMessages } from "@/i18n/locales/pagination";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
} from "@/components/ui/pagination";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  useListContext,
  useListPaginationContext,
  Translate,
  useTranslate,
} from "ra-core";

export function getListRecordOffset(
  page: number,
  perPage: number,
  recordOffset: unknown,
): number {
  return typeof recordOffset === "number" &&
    Number.isSafeInteger(recordOffset) &&
    recordOffset >= 0
    ? recordOffset
    : (page - 1) * perPage;
}

type PaginationProps = {
  rowsPerPageOptions?: number[];
  maxPage?: number;
  resultsRef?: RefObject<HTMLElement | null>;
  className?: string;
};

/**
 * A pagination component with page numbers and rows per page selector.
 *
 * Displays pagination controls with previous/next buttons, page numbers with ellipsis for long lists,
 * and a dropdown to change items per page. Works with List context.
 *
 * @see {@link https://marmelab.com/shadcn-admin-kit/docs/listpagination/ ListPagination documentation}
 *
 * @example
 * import { List, ListPagination } from '@/components/admin';
 *
 * const PostListPagination = () => (
 *   <ListPagination rowsPerPageOptions={[5, 10, 25]} />
 * );
 *
 * export const PostList = () => (
 *   <List pagination={<PostListPagination />}>
 *     // ...
 *   </List>
 * );
 */
export const ListPagination = (props: PaginationProps) => {
  const { data, meta } = useListContext();
  return (
    <PaginationControls
      {...props}
      rowCount={data?.length ?? 0}
      recordOffset={meta?.recordOffset}
    />
  );
};

// Only the range depends on list data. Keep selection and background
// refetches out of the controls while tracking the pagination context.
const PaginationControls = memo(function PaginationControls({
  rowsPerPageOptions = [5, 10, 25, 50],
  maxPage,
  resultsRef,
  className,
  rowCount,
  recordOffset,
}: PaginationProps & { rowCount: number; recordOffset: unknown }) {
  const mobile = useIsMobile();
  const t = useMessages(paginationMessages);
  const translate = useTranslate();
  const {
    hasPreviousPage,
    hasNextPage: sourceHasNextPage,
    page,
    perPage,
    setPerPage,
    total,
    setPage,
  } = useListPaginationContext();
  const hasNextPage =
    sourceHasNextPage && (maxPage === undefined || page < maxPage);

  const hasKnownTotal =
    typeof total === "number" && Number.isSafeInteger(total) && total >= 0;
  const isEmpty = rowCount === 0;
  const offset = getListRecordOffset(page, perPage, recordOffset);
  const pageStart = offset + 1;
  const pageEnd = offset + rowCount;
  const totalForRange = hasKnownTotal && pageEnd <= total ? total : undefined;
  const rangeTranslationKey = isEmpty
    ? "ra.navigation.empty_page_range_info"
    : totalForRange !== undefined
      ? "ra.navigation.page_range_info"
      : hasNextPage
        ? "ra.navigation.partial_page_range_info"
        : "ra.navigation.visible_page_range_info";

  const boundaryCount = 1;
  const siblingCount = 1;
  const estimatedPageCount = hasKnownTotal
    ? Math.max(1, Math.ceil(total / perPage))
    : 1;
  const hasNumberedPages =
    hasKnownTotal &&
    offset === (page - 1) * perPage &&
    page <= estimatedPageCount &&
    (!hasNextPage || page < estimatedPageCount);
  const count = Math.min(
    hasNumberedPages ? estimatedPageCount : 1,
    maxPage ?? Infinity,
  );

  const previousLabel = translate("ra.navigation.previous", {
    _: "Página anterior",
  });
  const nextLabel = translate("ra.navigation.next", { _: "Página siguiente" });

  const rangeSummary = (
    <div
      className="text-sm text-muted-foreground max-md:w-full max-md:text-center"
      aria-live="polite"
    >
      <Translate
        i18nKey={rangeTranslationKey}
        options={{
          offsetBegin: pageStart,
          offsetEnd: pageEnd,
          total: totalForRange ?? pageEnd,
        }}
      >
        {isEmpty
          ? "0 results"
          : totalForRange !== undefined
            ? `${pageStart}-${pageEnd} of ${totalForRange}`
            : `${pageStart}-${pageEnd} results`}
      </Translate>
    </div>
  );
  if (mobile) {
    const goToPage = (target: number) => {
      setPage(target);
      const results = resultsRef?.current;
      results?.focus({ preventScroll: true });
      results?.scrollIntoView?.({ block: "start" });
    };
    return (
      <div className={cn("grid min-w-0 w-full gap-2", className)}>
        {rangeSummary}
        {(hasPreviousPage || hasNextPage) && (
          <Pagination className="items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={previousLabel}
              disabled={!hasPreviousPage}
              onClick={() => goToPage(page - 1)}
            >
              <ChevronLeftIcon />
            </Button>
            <div className="flex min-w-0 flex-wrap items-center justify-center gap-2 text-sm tabular-nums">
              {hasNumberedPages ? (
                <label className="flex min-w-0 flex-wrap items-center justify-center gap-2">
                  {t("Page")}
                  <input
                    key={page}
                    className="w-16 rounded-md border border-input bg-background px-1 text-center"
                    type="number"
                    inputMode="numeric"
                    enterKeyHint="go"
                    min={1}
                    max={count}
                    defaultValue={page}
                    aria-label={t("Page")}
                    onFocus={(event) => event.currentTarget.select()}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        event.currentTarget.blur();
                      }
                    }}
                    onBlur={({ currentTarget }) => {
                      const target = currentTarget.valueAsNumber;
                      if (
                        Number.isInteger(target) &&
                        target >= 1 &&
                        target <= count
                      ) {
                        if (target !== page) goToPage(target);
                      } else {
                        currentTarget.value = String(page);
                      }
                    }}
                  />
                  <span>/ {count}</span>
                </label>
              ) : (
                <>
                  {page > 1 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={() => goToPage(1)}
                    >
                      1
                    </Button>
                  )}
                  <span aria-current="page">
                    {t("Page")} {page}
                  </span>
                </>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={nextLabel}
              disabled={!hasNextPage}
              onClick={() => goToPage(page + 1)}
            >
              <ChevronRightIcon />
            </Button>
          </Pagination>
        )}
      </div>
    );
  }

  const range = (start: number, end: number) => {
    const length = end - start + 1;
    return Array.from({ length }, (_, i) => start + i);
  };

  const startPages =
    !hasNumberedPages && page > 1
      ? [1, page]
      : range(1, Math.min(boundaryCount, count));
  const endPages = range(
    Math.max(count - boundaryCount + 1, boundaryCount + 1),
    count,
  );

  const siblingsStart = Math.max(
    Math.min(
      // Natural start
      page - siblingCount,
      // Lower boundary when page is high
      count - boundaryCount - siblingCount * 2 - 1,
    ),
    // Greater than startPages
    boundaryCount + 2,
  );

  const siblingsEnd = Math.min(
    Math.max(
      // Natural end
      page + siblingCount,
      // Upper boundary when page is low
      boundaryCount + siblingCount * 2 + 2,
    ),
    // Less than endPages
    count - boundaryCount - 1,
  );

  const siblingPages = range(siblingsStart, siblingsEnd);

  const pageChangeHandler = (newPage: number) => {
    return (event: React.MouseEvent<HTMLAnchorElement>) => {
      event.preventDefault();
      setPage(newPage);
    };
  };
  return (
    <div
      className={cn(
        "flex min-w-0 w-full max-w-full flex-wrap items-center justify-end gap-2 sm:gap-4",
        className,
      )}
    >
      <label className="hidden md:flex items-center space-x-2">
        <span className="text-sm font-medium">
          <Translate i18nKey="ra.navigation.page_rows_per_page">
            Rows per page
          </Translate>
        </span>
        <select
          className="h-8 w-fit rounded-md border border-input bg-background px-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
          value={perPage}
          onChange={(event) => setPerPage(Number(event.currentTarget.value))}
        >
          {!rowsPerPageOptions.includes(perPage) && (
            <option hidden value={perPage}>
              {perPage}
            </option>
          )}
          {rowsPerPageOptions.map((pageSize) => (
            <option key={pageSize} value={pageSize}>
              {pageSize}
            </option>
          ))}
        </select>
      </label>
      {rangeSummary}
      <Pagination className="-w-full -mx-auto">
        <PaginationContent>
          <PaginationItem>
            {hasPreviousPage ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <PaginationLink
                    href="#"
                    onClick={pageChangeHandler(page - 1)}
                    aria-label={previousLabel}
                  >
                    <ChevronLeftIcon />
                  </PaginationLink>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}>
                  {previousLabel}
                </TooltipContent>
              </Tooltip>
            ) : (
              <span className="inline-flex items-center justify-center gap-2 whitespace-nowrap text-sm font-medium size-9">
                <ChevronLeftIcon
                  aria-label={previousLabel}
                  size="16"
                  className="text-muted-foreground"
                />
              </span>
            )}
          </PaginationItem>
          {startPages.map((pageNumber) => (
            <PaginationItem key={pageNumber}>
              <PaginationLink
                href="#"
                onClick={pageChangeHandler(pageNumber)}
                isActive={pageNumber === page}
              >
                {pageNumber}
              </PaginationLink>
            </PaginationItem>
          ))}
          {siblingsStart > boundaryCount + 2 ? (
            <PaginationItem>
              <PaginationEllipsis />
            </PaginationItem>
          ) : boundaryCount + 1 < count - boundaryCount ? (
            <PaginationItem>
              <PaginationLink
                href="#"
                onClick={pageChangeHandler(boundaryCount + 1)}
                isActive={boundaryCount + 1 === page}
              >
                {boundaryCount + 1}
              </PaginationLink>
            </PaginationItem>
          ) : null}
          {siblingPages.map((pageNumber) => (
            <PaginationItem key={pageNumber}>
              <PaginationLink
                href="#"
                onClick={pageChangeHandler(pageNumber)}
                isActive={pageNumber === page}
              >
                {pageNumber}
              </PaginationLink>
            </PaginationItem>
          ))}
          {siblingsEnd < count - boundaryCount - 1 ? (
            <PaginationItem>
              <PaginationEllipsis />
            </PaginationItem>
          ) : count - boundaryCount > boundaryCount ? (
            <PaginationItem>
              <PaginationLink
                href="#"
                onClick={pageChangeHandler(count - boundaryCount)}
                isActive={count - boundaryCount === page}
              >
                {count - boundaryCount}
              </PaginationLink>
            </PaginationItem>
          ) : null}
          {endPages.map((pageNumber) => (
            <PaginationItem key={pageNumber}>
              <PaginationLink
                href="#"
                onClick={pageChangeHandler(pageNumber)}
                isActive={pageNumber === page}
              >
                {pageNumber}
              </PaginationLink>
            </PaginationItem>
          ))}
          <PaginationItem>
            {hasNextPage ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <PaginationLink
                    href="#"
                    onClick={pageChangeHandler(page + 1)}
                    size="default"
                    className={cn(
                      "gap-1 px-2.5 sm:pr-2.5",
                      !hasNextPage ? "opacity-50 cursor-not-allowed" : "",
                    )}
                    aria-label={nextLabel}
                  >
                    <ChevronRightIcon />
                  </PaginationLink>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}>
                  {nextLabel}
                </TooltipContent>
              </Tooltip>
            ) : (
              <span className="inline-flex items-center justify-center gap-2 whitespace-nowrap text-sm font-medium size-9">
                <ChevronRightIcon
                  aria-label={nextLabel}
                  size="16"
                  className="text-muted-foreground"
                />
              </span>
            )}
          </PaginationItem>
        </PaginationContent>
      </Pagination>
    </div>
  );
});

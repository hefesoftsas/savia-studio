import { preloadablePage } from "@/preloadable-page";
import { useMessages } from "@/i18n/core";
import { adminShellMessages } from "@/i18n/locales/admin-shell";
import type { ReactNode, Ref, ComponentProps } from "react";
import {
  Children,
  createElement,
  createContext,
  useContext,
  isValidElement,
  useCallback,
  Suspense,
  useMemo,
} from "react";
import type {
  DataTableBaseProps,
  ExtractRecordPaths,
  HintedString,
  Identifier,
  RaRecord,
  SortPayload,
} from "ra-core";
import {
  DataTableBase,
  DataTableRenderContext,
  FieldTitle,
  RecordContextProvider,
  useDataTableCallbacksContext,
  useDataTableConfigContext,
  useDataTableDataContext,
  useDataTableRenderContext,
  useDataTableSelectedIdsContext,
  useDataTableSortContext,
  useDataTableStoreContext,
  useGetPathForRecordCallback,
  useRecordContext,
  useResourceContext,
  useStore,
  useTranslate,
  useTranslateLabel,
  useNavigate,
} from "ra-core";
import { ArrowDownAZ, ArrowUpDown, ArrowUpZA } from "lucide-react";
import get from "lodash/get";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";

// The column preference belongs to the whole table. A subscription per
// cell makes mounting a page proportional to rows times columns.
const HiddenColumnsContext = createContext<readonly string[]>([]);

// Row links share the same router and resource definitions. Resolve the
// target using the clicked record, including asynchronous row callbacks.
const RowNavigationContext = createContext<
  (record: RaRecord, resource: string) => Promise<void>
>(async () => {});

function TableBindings({ children }: { children: ReactNode }) {
  const { rowClick } = useDataTableCallbacksContext();
  const navigate = useNavigate();
  const getPathForRecord = useGetPathForRecordCallback();

  const openRecord = useCallback(
    async (record: RaRecord, resource: string) => {
      const temporaryLink =
        typeof rowClick === "function"
          ? rowClick(record.id, resource, record)
          : rowClick;

      const link = isPromise(temporaryLink)
        ? await temporaryLink
        : temporaryLink;

      if (link === false) return;
      const path = await getPathForRecord({
        record,
        resource,
        link,
      });
      if (path === false || path == null) {
        return;
      }
      navigate(path, {
        state: { _scrollToTop: true },
      });
    },
    [rowClick, navigate, getPathForRecord],
  );

  const { storeKey, defaultHiddenColumns } = useDataTableStoreContext();
  const [hiddenColumns] = useStore<string[]>(storeKey, defaultHiddenColumns);
  return (
    <HiddenColumnsContext.Provider value={hiddenColumns}>
      <RowNavigationContext.Provider value={openRecord}>
        {children}
      </RowNavigationContext.Provider>
    </HiddenColumnsContext.Provider>
  );
}

// Screens with custom actions use the grid without importing the generic toolbar.
export function DataTableGrid<RecordType extends RaRecord = RaRecord>(
  props: DataTableGridProps<RecordType>,
) {
  const {
    children,
    className,
    rowClassName,
    controls,
    hasBulkActions = false,
    scrollViewportRef,
    virtualize = false,
    stackOnMobile = false,
    rowOffset = 0,
    ...rest
  } = props;
  const resourceFromContext = useResourceContext(props);
  const storeKey = props.storeKey || `${resourceFromContext}.datatable`;
  const [columnRanks] = useStore<number[]>(`${storeKey}_columnRanks`);
  const columns = columnRanks
    ? reorderChildren(children, columnRanks)
    : children;
  const shouldStackOnMobile = stackOnMobile && !virtualize && !hasBulkActions;

  const columnWidths = Children.toArray(columns).map((column) =>
    isValidElement<{ width?: number }>(column)
      ? (column.props.width ?? 200)
      : 200,
  );
  return (
    <DataTableBase<RecordType>
      hasBulkActions={hasBulkActions}
      loading={
        <DataTableLoading
          hasBulkActions={hasBulkActions}
          stackOnMobile={shouldStackOnMobile}
          className={className}
        />
      }
      empty={<DataTableEmpty />}
      {...rest}
    >
      <div
        className={cn(
          "rounded-md border",
          virtualize &&
            "[&_[data-slot=table-container]]:max-h-[min(60vh,560px)] [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10 [&_thead]:bg-background [&_td]:overflow-hidden [&_td]:text-ellipsis",
          className,
        )}
      >
        <TableBindings>
          <PageSelection>
            <Table
              ref={scrollViewportRef}
              stackOnMobile={shouldStackOnMobile}
              style={
                virtualize
                  ? {
                      tableLayout: "fixed",
                      width: columnWidths.reduce(
                        (a, b) => a + b,
                        hasBulkActions ? 44 : 0,
                      ),
                      minWidth: "100%",
                    }
                  : undefined
              }
              aria-rowcount={
                virtualize && rest.total !== undefined
                  ? rest.total + 1
                  : undefined
              }
            >
              {virtualize && (
                <colgroup>
                  {hasBulkActions && <col style={{ width: 44 }} />}
                  {columnWidths.map((width, index) => (
                    <col key={index} style={{ width }} />
                  ))}
                </colgroup>
              )}
              <DataTableRenderContext.Provider value="header">
                <DataTableHead>{columns}</DataTableHead>
              </DataTableRenderContext.Provider>
              {virtualize ? (
                <VirtualDataTableBody<RecordType>
                  rowOffset={rowOffset}
                  rowClassName={rowClassName}
                >
                  {columns}
                </VirtualDataTableBody>
              ) : (
                <DataTableBody<RecordType>
                  rowClassName={rowClassName}
                  rowOffset={rowOffset}
                >
                  {columns}
                </DataTableBody>
              )}
            </Table>
          </PageSelection>
        </TableBindings>
      </div>
      {controls}
    </DataTableBase>
  );
}

DataTableGrid.Col = DataTableColumn;

const PageSelectionContext = createContext<ReadonlySet<Identifier>>(new Set());

function PageSelection({ children }: { children: ReactNode }) {
  const data = useDataTableDataContext();
  const selectedIds = useDataTableSelectedIdsContext();
  const { hasBulkActions } = useDataTableConfigContext();
  const selected = useMemo(() => {
    const matches = new Set<Identifier>();
    if (!hasBulkActions || !data?.length || !selectedIds?.length)
      return matches;
    // Index only this page, even when the selection spans the collection.
    const page = new Set(data.map((record) => record.id));
    for (const id of selectedIds) {
      if (page.has(id)) matches.add(id);
      if (matches.size === page.size) break;
    }
    return matches;
  }, [hasBulkActions, data, selectedIds]);
  return (
    <PageSelectionContext.Provider value={selected}>
      {children}
    </PageSelectionContext.Provider>
  );
}

const DataTableHead = ({ children }: { children: ReactNode }) => {
  const t = useMessages(adminShellMessages);
  const data = useDataTableDataContext();
  const { hasBulkActions = false } = useDataTableConfigContext();
  const { onSelect } = useDataTableCallbacksContext();
  const selectedIds = useDataTableSelectedIdsContext();
  const selectedPage = useContext(PageSelectionContext);
  const allSelected =
    selectedPage.size > 0 &&
    Boolean(data?.every((record) => selectedPage.has(record.id)));
  const handleToggleSelectAll = (checked: boolean) => {
    if (!onSelect || !data || !selectedIds) return;
    onSelect(
      checked
        ? selectedIds.concat(
            data
              .filter((record) => !selectedPage.has(record.id))
              .map((record) => record.id),
          )
        : selectedIds.filter((id) => !selectedPage.has(id)),
    );
  };
  return (
    <TableHeader>
      <TableRow>
        {hasBulkActions ? (
          <TableHead className="w-11 px-0 text-center">
            <label className="mx-auto flex size-11 cursor-pointer items-center justify-center">
              <input
                type="checkbox"
                aria-label={t("Select this page")}
                ref={(element) => {
                  if (element)
                    element.indeterminate =
                      selectedPage.size > 0 && !allSelected;
                }}
                onChange={(event) =>
                  handleToggleSelectAll(event.target.checked)
                }
                checked={allSelected}
                className="size-5 shrink-0 cursor-pointer accent-primary focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              />
            </label>
          </TableHead>
        ) : null}
        {children}
      </TableRow>
    </TableHeader>
  );
};

const DataTableBody = <RecordType extends RaRecord = RaRecord>({
  children,
  rowClassName,
  rowOffset = 0,
}: {
  rowOffset?: number;
  children: ReactNode;
  rowClassName?: (record: RecordType) => string | undefined;
}) => {
  const data = useDataTableDataContext();
  return (
    <TableBody>
      {data?.map((record, rowIndex) => (
        <RecordContextProvider
          value={record}
          key={record.id ?? `row${rowIndex}`}
        >
          <DataTableRow
            className={rowClassName?.(record)}
            aria-rowindex={rowOffset + rowIndex + 2}
          >
            {children}
          </DataTableRow>
        </RecordContextProvider>
      ))}
    </TableBody>
  );
};

// A default Studio page fits in one bounded render.
const STATIC_ROW_LIMIT = 25;
const WindowedRows = preloadablePage(() => import("./windowed-rows"));

// When a large page is requested, fetch the virtualizer while the records load.
export function prepareTableRows(pageSize: number) {
  if (pageSize > STATIC_ROW_LIMIT)
    void WindowedRows.preload().catch(() => undefined);
}

const VirtualDataTableBody = <RecordType extends RaRecord = RaRecord>({
  children,
  rowClassName,
  rowOffset,
}: {
  children: ReactNode;
  rowClassName?: (record: RecordType) => string | undefined;
  rowOffset: number;
}) => {
  // Fixed tables never stack labels. Resolve standard columns once for
  // the page and share the same element across row context providers.
  const hidden = useContext(HiddenColumnsContext);
  const rowCells = useMemo(() => {
    const columns = Children.toArray(children).filter(
      (column) =>
        !isValidElement<DataTableColumnProps<RecordType>>(column) ||
        column.type !== DataTableColumn ||
        !hidden.includes(column.props.source!),
    );
    return <FixedRowCells<RecordType> columns={columns} />;
  }, [children, hidden]);
  const data = useDataTableDataContext() ?? [];
  const { hasBulkActions } = useDataTableConfigContext();
  // Small pages already have a bounded DOM and need no scroll observer.
  if (data.length <= STATIC_ROW_LIMIT)
    return (
      <DataTableBody<RecordType>
        rowClassName={rowClassName}
        rowOffset={rowOffset}
      >
        {rowCells}
      </DataTableBody>
    );
  const cells = Children.count(children) + (hasBulkActions ? 1 : 0);
  return (
    <Suspense
      fallback={
        <TableBody aria-busy="true">
          <tr>
            <td colSpan={cells}>
              <Skeleton className="h-40 w-full" />
            </td>
          </tr>
        </TableBody>
      }
    >
      <WindowedRows
        data={data}
        cells={cells}
        rowOffset={rowOffset}
        renderRow={(index, props) => (
          <RecordContextProvider value={data[index]}>
            <DataTableRow {...props} className={rowClassName?.(data[index])}>
              {rowCells}
            </DataTableRow>
          </RecordContextProvider>
        )}
      />
    </Suspense>
  );
};

function RowSelectionCell({ id, row }: { id: Identifier; row?: number }) {
  const t = useMessages(adminShellMessages);
  const record = useRecordContext();
  const name = [record?.displayName, record?.name, record?.title].find(
    (value) => typeof value === "string" && value.trim(),
  );
  const label = name
    ? t("Select %{name}", { name })
    : t("Select row %{number}", { number: row ?? id });
  const { handleToggleItem } = useDataTableCallbacksContext();
  const selectedPage = useContext(PageSelectionContext);
  const handleToggle = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation();
      if (!handleToggleItem) return;
      handleToggleItem(id, event);
    },
    [handleToggleItem, id],
  );

  // The context changes for every toggle, including selections on other
  // pages. Reuse the cell when this record's selection has not changed.
  const checked = selectedPage.has(id);
  return useMemo(
    () => (
      <TableCell
        className="w-11 cursor-pointer text-center"
        onClick={handleToggle}
      >
        <input
          type="checkbox"
          data-slot="checkbox"
          aria-label={label}
          className="mx-auto block size-5 shrink-0 cursor-pointer accent-primary focus-visible:ring-ring/50 focus-visible:ring-[3px]"
          checked={checked}
          readOnly
          onClick={handleToggle}
        />
      </TableCell>
    ),
    [checked, handleToggle, label],
  );
}

const DataTableRow = ({
  children,
  className,
  ...rowProps
}: ComponentProps<"tr">) => {
  const { rowClick } = useDataTableCallbacksContext();
  const { hasBulkActions = false } = useDataTableConfigContext();

  const record = useRecordContext();
  if (!record) {
    throw new Error("DataTableRow can only be used within a RecordContext");
  }

  const resource = useResourceContext();
  if (!resource) {
    throw new Error("DataTableRow can only be used within a ResourceContext");
  }

  const openRecord = useContext(RowNavigationContext);
  const handleClick = () => openRecord(record, resource);

  return (
    <TableRow
      {...rowProps}
      key={record.id}
      onClick={handleClick}
      onKeyDown={(event) => {
        rowProps.onKeyDown?.(event);
        if (
          event.target === event.currentTarget &&
          (event.key === "Enter" || event.key === " ")
        ) {
          event.preventDefault();
          void handleClick();
        }
      }}
      className={cn(rowClick !== false && "cursor-pointer", className)}
    >
      {hasBulkActions && (
        <RowSelectionCell
          id={record.id}
          row={
            rowProps["aria-rowindex"]
              ? rowProps["aria-rowindex"] - 1
              : undefined
          }
        />
      )}
      {children}
    </TableRow>
  );
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const isPromise = (value: any): value is Promise<any> =>
  value && typeof value.then === "function";

const DataTableEmpty = () => {
  const translate = useTranslate();

  return (
    <Alert>
      <AlertDescription>
        {translate("ra.navigation.no_results", {
          name: "resultados",
          _: "No se encontraron resultados.",
        })}
      </AlertDescription>
    </Alert>
  );
};

export const DataTableLoading = ({
  hasBulkActions = false,
  stackOnMobile = false,
  className,
}: {
  hasBulkActions?: boolean;
  stackOnMobile?: boolean;
  className?: string;
}) => {
  const t = useMessages(adminShellMessages);
  return (
    <div
      className={cn("rounded-md border bg-card overflow-hidden", className)}
      role="status"
      aria-label={t("Cargando datos…")}
    >
      <Table stackOnMobile={stackOnMobile}>
        <TableHeader>
          <TableRow>
            {hasBulkActions ? (
              <TableHead className="w-8">
                <Skeleton className="size-4" />
              </TableHead>
            ) : null}
            {Array.from({ length: 4 }, (_, i) => (
              <TableHead key={i}>
                <Skeleton className="h-4 w-24 my-2" />
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {Array.from({ length: 5 }, (_, rowIndex) => (
            <TableRow key={rowIndex}>
              {hasBulkActions ? (
                <TableCell className="w-8">
                  <Skeleton className="size-4" />
                </TableCell>
              ) : null}
              {Array.from({ length: 4 }, (_, colIndex) => (
                <TableCell key={colIndex} className="py-3.5">
                  <Skeleton
                    className={cn(
                      "h-4",
                      colIndex === 0
                        ? "w-20"
                        : colIndex === 1
                          ? "w-40"
                          : colIndex === 2
                            ? "w-28"
                            : "w-24",
                    )}
                  />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
};

export interface DataTableGridProps<
  RecordType extends RaRecord = RaRecord,
> extends Partial<DataTableBaseProps<RecordType>> {
  children: ReactNode;
  className?: string;
  rowClassName?: (record: RecordType) => string | undefined;
  controls?: ReactNode;
  scrollViewportRef?: Ref<HTMLDivElement>;
  /** Mount only visible rows in a bounded scroll viewport. */
  virtualize?: boolean;
  /** Stack record fields on mobile for non-virtualized tables without bulk actions. */
  stackOnMobile?: boolean;
  rowOffset?: number;
}

export const ColumnSelectorContext = createContext<
  typeof import("./columns-button").ColumnsSelectorItem | null
>(null);

export function DataTableColumn<
  RecordType extends RaRecord<Identifier> = RaRecord<Identifier>,
>(props: DataTableColumnProps<RecordType>) {
  const renderContext = useDataTableRenderContext();
  switch (renderContext) {
    case "columnsSelector":
      return (
        <ColumnSelectorContext.Consumer>
          {(Item) => Item && <Item<RecordType> {...props} />}
        </ColumnSelectorContext.Consumer>
      );
    case "header":
      return <DataTableHeadCell {...props} />;
    case "data":
      return <DataTableCell {...props} />;
  }
}

/**
 * Reorder children based on columnRanks
 *
 * Note that columnRanks may be shorter than the number of children
 */
const reorderChildren = (children: ReactNode, columnRanks: number[]) =>
  Children.toArray(children).reduce((acc: ReactNode[], child, index) => {
    const rank = columnRanks.indexOf(index);
    if (rank === -1) {
      // if the column is not in columnRanks, keep it at the same index
      acc[index] = child;
    } else {
      // if the column is in columnRanks, move it to the rank index
      acc[rank] = child;
    }
    return acc;
  }, []);

function DataTableHeadCell<
  RecordType extends RaRecord<Identifier> = RaRecord<Identifier>,
>(props: DataTableColumnProps<RecordType>) {
  const {
    disableSort,
    source,
    label,
    sortByOrder,
    className,
    headerClassName,
  } = props;

  const sort = useDataTableSortContext();
  const { handleSort } = useDataTableCallbacksContext();
  const resource = useResourceContext();
  const translate = useTranslate();
  const translateLabel = useTranslateLabel();
  const hiddenColumns = useContext(HiddenColumnsContext);
  const isColumnHidden = hiddenColumns.includes(source!);
  if (isColumnHidden) return null;

  const nextSortOrder =
    sort && sort.field === source
      ? oppositeOrder[sort.order]
      : (sortByOrder ?? "ASC");
  const fieldLabel = translateLabel({
    label: typeof label === "string" ? label : undefined,
    resource,
    source,
  });
  const sortLabel = translate("ra.sort.sort_by", {
    field: fieldLabel,
    field_lower_first:
      typeof fieldLabel === "string"
        ? fieldLabel.charAt(0).toLowerCase() + fieldLabel.slice(1)
        : undefined,
    order: translate(`ra.sort.${nextSortOrder}`),
    _: translate("ra.action.sort"),
  });

  return (
    <TableHead className={cn(className, headerClassName)}>
      {handleSort && sort && !disableSort && source ? (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="group -ml-3 -mr-3 h-8 data-[state=open]:bg-accent cursor-pointer"
                data-field={source}
                onClick={handleSort}
              >
                {headerClassName?.includes("text-right") ? null : (
                  <FieldTitle
                    label={label}
                    source={source}
                    resource={resource}
                  />
                )}
                {sort.field === source ? (
                  sort.order === "ASC" ? (
                    <ArrowDownAZ className="ml-2 h-6 w-6" />
                  ) : (
                    <ArrowUpZA className="ml-2 h-6 w-6" />
                  )
                ) : (
                  <ArrowUpDown
                    aria-hidden="true"
                    className="ml-2 h-3.5 w-3.5 opacity-35 transition-opacity group-hover:opacity-75"
                  />
                )}
                {headerClassName?.includes("text-right") ? (
                  <FieldTitle
                    label={label}
                    source={source}
                    resource={resource}
                  />
                ) : null}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              <p>{sortLabel}</p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : (
        <FieldTitle label={label} source={source} resource={resource} />
      )}
    </TableHead>
  );
}

const oppositeOrder: Record<SortPayload["order"], SortPayload["order"]> = {
  ASC: "DESC",
  DESC: "ASC",
};

function DataTableCell<
  RecordType extends RaRecord<Identifier> = RaRecord<Identifier>,
>(props: DataTableColumnProps<RecordType>) {
  const { source, label } = props;
  const hiddenColumns = useContext(HiddenColumnsContext);
  const record = useRecordContext<RecordType>();
  const resource = useResourceContext();
  if (hiddenColumns.includes(source!)) return null;
  return renderCell(
    props,
    record,
    undefined,
    source ? (
      <FieldTitle label={label} source={source} resource={resource} />
    ) : undefined,
  );
}

function FixedRowCells<RecordType extends RaRecord>({
  columns,
}: {
  columns: ReactNode[];
}) {
  const record = useRecordContext<RecordType>();
  return columns.map((column) =>
    isValidElement<DataTableColumnProps<RecordType>>(column) &&
    column.type === DataTableColumn
      ? renderCell(column.props, record, column.key)
      : column,
  );
}

function renderCell<RecordType extends RaRecord>(
  props: DataTableColumnProps<RecordType>,
  record: RecordType | undefined,
  key?: React.Key | null,
  mobileLabel?: ReactNode,
) {
  const {
    children,
    render,
    field,
    source,
    className,
    cellClassName,
    conditionalClassName,
  } = props;
  if (!render && !field && !children && !source) {
    throw new Error(
      "DataTableColumn: Missing at least one of the following props: render, field, children, or source",
    );
  }

  return (
    <TableCell
      key={key}
      mobileLabel={mobileLabel}
      className={cn(
        "py-1",
        className,
        cellClassName,
        record && conditionalClassName?.(record),
      )}
    >
      {children ??
        (render
          ? record && render(record)
          : field
            ? createElement(field, { source })
            : get(record, source!))}
    </TableCell>
  );
}

export interface DataTableColumnProps<
  RecordType extends RaRecord<Identifier> = RaRecord<Identifier>,
> {
  width?: number;
  className?: string;
  cellClassName?: string;
  headerClassName?: string;
  conditionalClassName?: (record: RecordType) => string | false | undefined;
  children?: ReactNode;
  render?: (record: RecordType) => React.ReactNode;
  field?: React.ElementType;
  source?: NoInfer<HintedString<ExtractRecordPaths<RecordType>>>;
  label?: React.ReactNode;
  disableSort?: boolean;
  sortByOrder?: SortPayload["order"];
}

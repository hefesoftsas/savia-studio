import { cn } from "@/lib/utils";
import { isValidElement, type ReactNode } from "react";
import {
  DataTableRenderContext,
  type Identifier,
  type RaRecord,
  type ExtractRecordPaths,
  type HintedString,
} from "ra-core";
import {
  DataTableGrid,
  DataTableColumn,
  ColumnSelectorContext,
  type DataTableGridProps,
  type DataTableColumnProps,
} from "./data-table-grid";
export {
  DataTableColumn,
  DataTableLoading,
  prepareTableRows,
  type DataTableColumnProps,
} from "./data-table-grid";
import {
  ColumnsSelector,
  ColumnsSelectorItem,
} from "@/components/admin/columns-button";
import { NumberField } from "@/components/admin/number-field";
import {
  BulkActionsToolbar,
  BulkActionsToolbarChildren,
} from "@/components/admin/bulk-actions-toolbar";

export interface DataTableProps<
  RecordType extends RaRecord = RaRecord,
> extends Omit<DataTableGridProps<RecordType>, "controls"> {
  bulkActionButtons?: ReactNode;
  bulkActionsToolbar?: ReactNode;
  /** Disable the ColumnsButton portal for screens with their own column picker. */
  columnSelector?: boolean;
}

const defaultBulkActionButtons = <BulkActionsToolbarChildren />;

/**
 * A powerful data table with sorting, selection, and column customization.
 *
 * Displays records in a table with built-in support for column sorting, bulk selection, row clicks,
 * and column visibility controls. Use DataTable.Col to define columns.
 *
 * @see {@link https://marmelab.com/shadcn-admin-kit/docs/datatable/ DataTable documentation}
 *
 * @example
 * import { List, DataTable, ReferenceField, EditButton } from '@/components/admin';
 *
 * export const PostList = () => (
 *   <List>
 *     <DataTable>
 *       <DataTable.Col source="id" />
 *       <DataTable.Col label="User">
 *         <ReferenceField source="user_id" reference="users" />
 *       </DataTable.Col>
 *       <DataTable.Col source="title" />
 *       <DataTable.Col>
 *         <EditButton />
 *       </DataTable.Col>
 *     </DataTable>
 *   </List>
 * );
 */
export function DataTable<RecordType extends RaRecord = RaRecord>(
  props: DataTableProps<RecordType>,
) {
  const {
    bulkActionButtons = defaultBulkActionButtons,
    bulkActionsToolbar,
    hasBulkActions = Boolean(bulkActionsToolbar) || bulkActionButtons !== false,
    columnSelector = true,
    ...grid
  } = props;
  return (
    <DataTableGrid<RecordType>
      {...grid}
      hasBulkActions={hasBulkActions}
      controls={
        <>
          {bulkActionsToolbar ??
            (bulkActionButtons !== false && (
              <BulkActionsToolbar>
                {isValidElement(bulkActionButtons)
                  ? bulkActionButtons
                  : defaultBulkActionButtons}
              </BulkActionsToolbar>
            ))}
          {columnSelector && (
            <DataTableRenderContext.Provider value="columnsSelector">
              <ColumnSelectorContext.Provider value={ColumnsSelectorItem}>
                <ColumnsSelector>{grid.children}</ColumnsSelector>
              </ColumnSelectorContext.Provider>
            </DataTableRenderContext.Provider>
          )}
        </>
      }
    />
  );
}

DataTable.Col = DataTableColumn;
DataTable.NumberCol = DataTableNumberColumn;

export function DataTableNumberColumn<
  RecordType extends RaRecord<Identifier> = RaRecord<Identifier>,
>(props: DataTableNumberColumnProps<RecordType>) {
  const {
    source,
    options,
    locales,
    className,
    headerClassName,
    cellClassName,
    ...rest
  } = props;
  return (
    <DataTableColumn
      source={source}
      {...rest}
      className={className}
      headerClassName={cn("text-right", headerClassName)}
      cellClassName={cn("text-right", cellClassName)}
    >
      <NumberField source={source} options={options} locales={locales} />
    </DataTableColumn>
  );
}

export interface DataTableNumberColumnProps<
  RecordType extends RaRecord<Identifier> = RaRecord<Identifier>,
> extends DataTableColumnProps<RecordType> {
  source: NoInfer<HintedString<ExtractRecordPaths<RecordType>>>;
  locales?: string | string[];
  options?: Intl.NumberFormatOptions;
}

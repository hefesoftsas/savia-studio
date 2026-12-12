import type {
  MyDayWidget,
  MyDayWidgetsLayout,
} from "@savia/studio-shared/my-day-widgets";

export type { MyDayWidget, MyDayWidgetsLayout };

export type {
  WidgetTenant,
  WidgetCollection,
} from "../workspace-catalog/collections";

export type WidgetCollectionField = {
  name: string;
  label: string;
  type: string;
};

export type WidgetCollectionSchema = {
  apiBasePath: string;
  name: string;
  label: string;
  version?: number;
  createdAt?: string;
  fields: WidgetCollectionField[];
  hubspot?: true;
  sortSupported?: false;
  summarySupported?: false;
};

export type WidgetRecord = {
  id: string;
  created_at?: string;
  updated_at?: string;
  [key: string]: unknown;
};

export type WidgetRecordsPage = {
  data: WidgetRecord[];
  total?: number;
};

export type WidgetSummaryGroup = {
  value: string;
  count: number;
  amount?: number;
};

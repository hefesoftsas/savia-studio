import type { PluginApi } from "@savia/studio-shared/plugin-api";
import type { ReactNode } from "react";
import { day, loadRecords, type WorkRecord } from "./data";
import "./analytics.css";

export type AnalyticsRange = { from: string; to: string };
export function validRange({ from, to }: AnalyticsRange) {
  return (
    from.length === 10 &&
    to.length === 10 &&
    day(from) !== null &&
    day(to) !== null &&
    from <= to
  );
}

/** A failed collection is absent, never an empty dataset or a partially loaded page. */
export async function readAnalyticsSources<K extends string>(
  api: PluginApi,
  sources: Readonly<Record<K, string>>,
  signal?: AbortSignal,
) {
  const data: Partial<Record<K, WorkRecord[]>> = {};
  const unavailable: K[] = [];
  const queue = Object.keys(sources) as K[];
  signal?.throwIfAborted();
  // describe() downloads the full catalog. Share a single authorized response
  // within this snapshot only, never across principals or refreshes.
  const serverCatalog = new Set(
    (await api.collections.list()).map(({ name }) => name),
  );
  async function readNext() {
    while (queue.length) {
      signal?.throwIfAborted();
      const key = queue.shift()!;
      try {
        data[key] = await loadRecords(api, sources[key], {
          allPages: true,
          preferServerReads: true,
          serverCatalog,
          signal,
        });
      } catch {
        unavailable.push(key);
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(queue.length, 3) }, readNext),
  );
  signal?.throwIfAborted();
  return { data, unavailable };
}

export type AnalyticsCard = {
  id: string;
  title: string;
  value: string;
  /** Omit for values without a meaningful percentage scale. */
  percentage?: number | null;
  detail?: ReactNode;
  note?: string;
  available?: boolean;
  direction?: "higher" | "lower";
};

export function AnalyticsDashboard({
  title,
  filters,
  children,
  cards,
}: {
  title: string;
  filters?: ReactNode;
  children?: ReactNode;
  cards: readonly AnalyticsCard[];
}) {
  return (
    <section className="savia-analytics" aria-label={title}>
      <h2>{title}</h2>
      {filters && <div className="savia-analytics-filters">{filters}</div>}
      {children}
      <div className="savia-analytics-grid">
        {cards.map((card) => (
          <article
            key={card.id}
            aria-label={card.title}
            data-direction={card.direction}
            data-available={card.available}
          >
            <h3>{card.title}</h3>
            <strong>{card.value}</strong>
            {typeof card.percentage === "number" &&
              Number.isFinite(card.percentage) && (
                <div className="savia-analytics-track" aria-hidden="true">
                  <span
                    style={{
                      width: Math.max(0, Math.min(100, card.percentage)) + "%",
                    }}
                  />
                </div>
              )}
            {card.detail}
            {card.note && <small>{card.note}</small>}
          </article>
        ))}
      </div>
    </section>
  );
}

export function AnalyticsDates({
  range,
  onChange,
  labels,
}: {
  range: AnalyticsRange;
  onChange: (value: AnalyticsRange) => void;
  labels: { from: string; to: string; invalid: string };
}) {
  return (
    <>
      {(["from", "to"] as const).map((key) => (
        <label key={key} className="analytics-date">
          {labels[key]}
          <input
            type="date"
            required
            value={range[key]}
            aria-invalid={!validRange(range)}
            onChange={(event) =>
              onChange({ ...range, [key]: event.currentTarget.value })
            }
          />
        </label>
      ))}
      {!validRange(range) && <span role="alert">{labels.invalid}</span>}
    </>
  );
}
export { categoryCounts } from "./analytics-groups";

import { useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { AppLocale } from "@/i18n/app-locale";
import { intlLocale, useAppLocale, useMessages } from "@/i18n/core";
import { bookingMessages } from "./booking-messages";
import {
  citySearchKey,
  commonTimeZones,
  timeZoneCity,
} from "./booking-time-zone";
import { bookingTimeZoneSchema } from "./booking-types";

const searchOption = "search-other-city";

// Browsers can report aliases such as America/Buenos_Aires for the same city.
// Keep the stored identifier and the menu order when one of them is selected.
function cityOptions(
  zones: (string | undefined)[],
  selected: string,
  locale: AppLocale,
) {
  const names = new Map<string, string>();
  for (const zone of zones) {
    if (!zone) continue;
    const city = timeZoneCity(zone, locale);
    if (!names.has(city) || zone === selected) names.set(city, zone);
  }
  return Array.from(names, ([city, zone]) => ({ city, zone }));
}

export function BookingTimeZoneSelect({
  id,
  value,
  businessTimeZone,
  className,
  onChange,
}: {
  id?: string;
  value: string;
  businessTimeZone?: string;
  className: string;
  onChange: (zone: string) => void;
}) {
  const t = useMessages(bookingMessages);
  const locale = useAppLocale();
  const [open, setOpen] = useState(false);
  const selector = useRef<HTMLSelectElement>(null);
  const suggested = useMemo(() => {
    const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const ordered = [...commonTimeZones].sort((a, b) =>
      timeZoneCity(a, locale).localeCompare(
        timeZoneCity(b, locale),
        intlLocale(locale),
      ),
    );
    return cityOptions(
      [businessTimeZone, local, ...ordered, value],
      value,
      locale,
    );
  }, [value, businessTimeZone, locale]);

  return (
    <>
      <select
        ref={selector}
        id={id}
        aria-label={t("Time zone")}
        className={className}
        value={value}
        onChange={(event) => {
          const zone = event.currentTarget.value;
          if (zone === searchOption) setOpen(true);
          else onChange(zone);
        }}
      >
        {!value && (
          <option value="" disabled>
            {t("Choose a city")}
          </option>
        )}
        {suggested.map(({ city, zone }) => (
          <option key={zone} value={zone}>
            {city}
          </option>
        ))}
        <option value={searchOption}>{t("Search for another city…")}</option>
      </select>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            selector.current?.focus({ preventScroll: true });
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("Time zone")}</DialogTitle>
            <DialogDescription>
              {t("Choose your city or one in the same time zone.")}
            </DialogDescription>
          </DialogHeader>
          <CitySearch
            suggested={suggested}
            selected={value}
            onSelect={(zone) => {
              onChange(zone);
              setOpen(false);
            }}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

function CitySearch({
  suggested,
  selected,
  onSelect,
}: {
  suggested: { city: string; zone: string }[];
  selected: string;
  onSelect: (zone: string) => void;
}) {
  const t = useMessages(bookingMessages);
  const locale = useAppLocale();
  const [query, setQuery] = useState("");
  const cities = useMemo(() => {
    const zones = [
      ...suggested.map(({ zone }) => zone),
      ...(Intl.supportedValuesOf?.("timeZone") ?? []),
    ];
    const order = new Intl.Collator(intlLocale(locale));
    return cityOptions(zones, selected, locale)
      .map(({ city, zone }) => ({
        city,
        zone,
        key: citySearchKey(city + " " + zone),
      }))
      .sort((a, b) => order.compare(a.city, b.city));
  }, [suggested, selected, locale]);
  const key = citySearchKey(query);
  const results = cities.filter((item) => item.key.includes(key));
  const typed = query.trim();
  // Keep older identifiers and names accepted by browsers without a zone list.
  if (
    typed &&
    !results.some((item) => item.zone.toLowerCase() === typed.toLowerCase()) &&
    bookingTimeZoneSchema.safeParse(typed).success
  ) {
    results.unshift({ zone: typed, city: timeZoneCity(typed, locale), key });
  }
  return (
    <Command
      shouldFilter={false}
      label={t("Search by city")}
      className="min-w-0 **:data-[slot=command-input-wrapper]:h-12 **:data-[slot=command-input-wrapper]:shrink-0"
      style={{
        height:
          "clamp(8rem, calc(var(--savia-visible-height, 100dvh) - 11rem), min(48dvh, 24rem))",
      }}
    >
      <CommandInput
        autoComplete="off"
        placeholder={t("Search by city")}
        value={query}
        onValueChange={setQuery}
      />
      <CommandList className="min-h-0 max-h-none pt-1">
        {results.map(({ zone, city }) => (
          <CommandItem
            key={zone}
            value={zone}
            className="min-h-11 px-3"
            onSelect={() => onSelect(zone)}
          >
            {city}
            {zone === selected && (
              <Check aria-hidden="true" className="ml-auto size-4" />
            )}
          </CommandItem>
        ))}
      </CommandList>
      {results.length === 0 && (
        <p role="status" className="p-4 text-sm text-muted-foreground">
          {t("No match. Try a nearby city.")}
        </p>
      )}
    </Command>
  );
}

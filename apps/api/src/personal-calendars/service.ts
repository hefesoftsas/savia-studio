import {
  calendarLimits,
  calendarPreferencesSchema,
  createCalendarSourceSchema,
  type CalendarPreferences,
  type CalendarRange,
  type CalendarSource,
  type CalendarSourceEvents,
  type CreateCalendarSourceInput,
  type UpdateCalendarSourceInput,
} from "@savia/studio-shared/calendar-contracts";
import { CalendarCipher } from "./cipher";
import {
  CalendarSourceNotFoundError,
  PersonalCalendarRepository,
  type StoredCalendarPayload,
  type StoredCalendarSource,
  type StoredCalendarValidators,
} from "./repository";
import { expandCalendar, validateCalendar, CalendarIcalError } from "./ical";
import {
  fetchCalendar,
  normalizeCalendarUrl,
  CalendarTransportError,
} from "./transport";

export class PersonalCalendarServiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PersonalCalendarServiceError";
  }
}

type CalendarSnapshot = {
  payload: StoredCalendarPayload;
  lastSyncedAt: string | null;
  timeZone: string;
  error: string | null;
};

export class PersonalCalendarService {
  private readonly repository: PersonalCalendarRepository;
  private readonly cipher: CalendarCipher;

  constructor(
    database: D1Database,
    private readonly options: { secret?: string; fetcher?: typeof fetch } = {},
  ) {
    this.cipher = new CalendarCipher(options.secret);
    this.repository = new PersonalCalendarRepository(database, this.cipher);
  }

  list(principalId: string): Promise<CalendarSource[]> {
    return this.repository.list(principalId);
  }

  async create(
    principalId: string,
    rawInput: CreateCalendarSourceInput,
  ): Promise<CalendarSource> {
    const input = createCalendarSourceSchema.parse(rawInput);
    this.cipher.ensureAvailable();
    let payload: StoredCalendarPayload;
    let validators: StoredCalendarValidators | undefined;
    let lastSyncedAt: string | null = null;
    if (input.kind === "import") {
      try {
        validateCalendar(input.content, input.timeZone);
      } catch (error) {
        throw new CalendarIcalError(
          error instanceof Error
            ? error.message
            : "The calendar file is invalid.",
        );
      }
      payload = { content: input.content };
    } else {
      const url = normalizeCalendarUrl(input.url);
      const fetched = await fetchCalendar({
        url: url.href,
        fetcher: this.options.fetcher,
      });
      if (fetched.status !== 200 || !fetched.content)
        throw new CalendarTransportError(
          "The new calendar subscription did not return a valid calendar.",
        );
      validateCalendar(fetched.content, input.timeZone);
      payload = { url: url.href, content: fetched.content };
      validators = fetched.validators;
      lastSyncedAt = new Date().toISOString();
    }
    const source = await this.repository.create(
      principalId,
      input,
      payload,
      validators ?? null,
      lastSyncedAt,
    );
    return (
      (await this.repository.list(principalId)).find(
        (item) => item.id === source.id,
      ) ?? source
    );
  }

  async update(
    principalId: string,
    sourceId: string,
    patch: UpdateCalendarSourceInput,
  ): Promise<CalendarSource> {
    return this.repository.update(principalId, sourceId, patch);
  }

  delete(principalId: string, sourceId: string): Promise<void> {
    return this.repository.delete(principalId, sourceId);
  }

  async events(
    principalId: string,
    sourceId: string,
    range: CalendarRange & { allDayInSourceTimeZone?: boolean },
  ): Promise<CalendarSourceEvents> {
    if (
      Date.parse(range.to) - Date.parse(range.from) >
      calendarLimits.maxDays * 86_400_000
    ) {
      throw new PersonalCalendarServiceError(
        "Calendar event ranges must not exceed 62 days.",
      );
    }
    // This owner-scoped lookup deliberately precedes any decryption or fetch.
    const stored = await this.repository.readPrivate(principalId, sourceId);
    const lastSyncedAt = stored.row.last_synced_at;
    const shouldRefresh =
      stored.row.kind === "subscription" &&
      (range.refresh === true ||
        !lastSyncedAt ||
        Date.now() - Date.parse(lastSyncedAt) >= calendarLimits.freshnessMs);
    const snapshot = shouldRefresh
      ? await this.synchronize(stored)
      : {
          payload: stored.payload,
          lastSyncedAt,
          timeZone: stored.row.time_zone,
          error: null,
        };

    try {
      const data = expandCalendar(snapshot.payload.content, {
        sourceId,
        from: range.from,
        to: range.to,
        timeZone: snapshot.timeZone,
        allDayInSourceTimeZone: range.allDayInSourceTimeZone,
      });
      return {
        data,
        stale: snapshot.error !== null,
        error: snapshot.error,
        lastSyncedAt: snapshot.lastSyncedAt,
      };
    } catch (cause) {
      if (cause instanceof CalendarIcalError)
        throw new PersonalCalendarServiceError(cause.message);
      throw cause;
    }
  }

  async refresh(
    principalId: string,
    sourceId: string,
  ): Promise<CalendarSource> {
    const before = await this.repository.readMetadata(principalId, sourceId);
    if (before.kind !== "subscription")
      throw new PersonalCalendarServiceError(
        "Imported calendar copies cannot be refreshed.",
      );
    const stored = await this.repository.readPrivate(principalId, sourceId);
    const result = await this.synchronize(stored);
    if (result.error) throw new PersonalCalendarServiceError(result.error);
    return this.repository.readMetadata(principalId, sourceId);
  }

  private async synchronize(
    stored: StoredCalendarSource,
  ): Promise<CalendarSnapshot> {
    const { row, payload } = stored;
    const sourceId = row.id;
    const principalId = row.principal_id;
    const timeZone = row.time_zone;
    try {
      if (!payload.url)
        throw new CalendarTransportError(
          "The saved subscription address is missing.",
        );
      const fetched = await fetchCalendar({
        url: payload.url,
        validators: stored.validators,
        fetcher: this.options.fetcher,
      });
      const refreshed =
        fetched.status === 304
          ? payload
          : { url: payload.url, content: fetched.content! };
      if (fetched.status === 200) validateCalendar(refreshed.content, timeZone);
      const write = {
        principalId,
        sourceId,
        expectedRevision: row.revision,
        validators: fetched.validators,
        syncedAt: new Date().toISOString(),
      };
      const saved =
        fetched.status === 304
          ? await this.repository.saveValidatorsAfterNotModified(write)
          : await this.repository.replaceAfterRefresh({
              ...write,
              payload: refreshed,
            });
      if (saved)
        return {
          payload: refreshed,
          lastSyncedAt: write.syncedAt,
          timeZone,
          error: null,
        };

      const current = await this.repository.readPrivate(principalId, sourceId);
      // Both successful refresh paths reseal the validators, even for
      // unchanged data or timestamps. Metadata edits leave them intact.
      const refreshedMeanwhile =
        current.row.last_synced_at !== null &&
        current.row.encrypted_validators !== row.encrypted_validators;
      const matchesVerifiedFeed =
        current.payload.url === refreshed.url &&
        current.payload.content === refreshed.content &&
        current.row.time_zone === timeZone;
      return {
        payload: current.payload,
        lastSyncedAt: current.row.last_synced_at,
        timeZone: current.row.time_zone,
        error:
          refreshedMeanwhile && matchesVerifiedFeed
            ? null
            : "The calendar source changed during synchronization.",
      };
    } catch (cause) {
      if (cause instanceof CalendarSourceNotFoundError) throw cause;
      return {
        payload,
        lastSyncedAt: row.last_synced_at,
        timeZone,
        error:
          cause instanceof CalendarIcalError ||
          cause instanceof CalendarTransportError
            ? cause.message
            : "The calendar feed could not be refreshed.",
      };
    }
  }

  async getPreferences(principalId: string): Promise<CalendarPreferences> {
    const value = await this.repository.getPreferences(principalId);
    return calendarPreferencesSchema.parse(value ?? {});
  }

  async savePreferences(
    principalId: string,
    input: unknown,
  ): Promise<CalendarPreferences> {
    const preferences = calendarPreferencesSchema.parse(input);
    await this.repository.savePreferences(principalId, preferences);
    return preferences;
  }
}

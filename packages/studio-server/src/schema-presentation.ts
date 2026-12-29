import { canonicalJson } from "@savia/studio-shared/canonical-json";
import {
  usesNativeRecordStorage,
  type StudioObject,
} from "@savia/studio-shared/metadata";

// Omit only known presentation properties. New field settings and extension
// keys must keep taking the validation and migration path by default.
function recordConfig({ config }: StudioObject) {
  const { studio, fields } = config;
  const conditionalSections =
    studio?.sections?.filter((s) => s.visibleWhen) ?? [];
  const conditionalIds = new Set(conditionalSections.map((s) => s.id));
  return canonicalJson({
    ...config,
    fieldOrder: undefined,
    settings: config.settings ?? {},
    studio: {
      ...studio,
      columns: undefined,
      screen: undefined,
      wizard: undefined,
      sections: Object.fromEntries(
        conditionalSections.map(({ id, visibleWhen }) => [id, visibleWhen]),
      ),
    },
    fields: Object.fromEntries(
      Object.entries(fields).map(([name, field]) => [
        name,
        {
          ...field,
          label: undefined,
          labels: undefined,
          description: undefined,
          placeholder: undefined,
          helpText: undefined,
          options: field.options?.map((option) => ({
            ...option,
            label: undefined,
            labels: undefined,
          })),
          config: {
            ...field.config,
            width: undefined,
            step: undefined,
            // A conditional section controls when required fields are validated.
            section: conditionalIds.has(String(field.config?.section))
              ? field.config?.section
              : undefined,
          },
        },
      ]),
    ),
  });
}

export function sameRecordSchema(previous: StudioObject, next: StudioObject) {
  return (
    usesNativeRecordStorage(previous) &&
    usesNativeRecordStorage(next) &&
    !previous.config.studio?.requestPage &&
    !next.config.studio?.requestPage &&
    recordConfig(previous) === recordConfig(next)
  );
}

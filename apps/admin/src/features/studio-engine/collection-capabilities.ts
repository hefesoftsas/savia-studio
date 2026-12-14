import {
  usesNativeRecordStorage,
  type StudioObject,
} from "@savia/studio-shared/metadata";
export type { CollectionCapabilities } from "@savia/studio-shared/metadata";
export { collectionCapabilities } from "../workspace-catalog/capabilities";
/** Trash, import and other tooling for collections without scoped capabilities. */
export function supportsLocalRecordTools(object: StudioObject): boolean {
  return (
    usesNativeRecordStorage(object) &&
    !object.config.studio?.capabilities &&
    !object.config.studio?.requestPage?.crud
  );
}

import type { TrustedExtension } from "./extension-registry";

/** Releases with no compiled extensions have nothing to parse on startup. */
export class ExtensionRegistryView {
  #extensions: ReadonlyMap<string, TrustedExtension>;

  protected constructor(entries: ReadonlyMap<string, TrustedExtension>) {
    this.#extensions = entries;
  }

  static empty(): ExtensionRegistryView {
    return new ExtensionRegistryView(new Map());
  }

  get(id: string): TrustedExtension | undefined {
    return this.#extensions.get(id);
  }

  ids(): string[] {
    return [...this.#extensions.keys()].sort((left, right) =>
      left.localeCompare(right),
    );
  }

  isBuiltIn(id: string): boolean {
    return this.#extensions.get(id)?.builtIn === true;
  }
}

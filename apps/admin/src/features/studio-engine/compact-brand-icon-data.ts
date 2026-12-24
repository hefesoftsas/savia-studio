type CompactNode = [
  type: string,
  props: Record<string, unknown>,
  children: Array<number | string>,
];

type CompactVariant = {
  viewBox?: string;
  fill?: string;
  stroke?: string;
  children: Array<number | string>;
};

export type CompactBrandIconConfig = {
  nodes: CompactNode[];
  strings: string[];
  stringRefPrefix: string;
  variants: Record<string, CompactVariant>;
  namespaceIds: boolean;
};

type PackedNode = [
  type: string,
  props: Record<string, unknown>,
  children?: CompactNode[2],
];
type PackedVariant = [
  name: string,
  children: CompactVariant["children"],
  viewBox?: string | null,
  fill?: string | null,
  stroke?: string | null,
];

// More than 6,000 lazy modules share this wire format. Keep repeated SVG
// property names in the renderer instead of serializing them in every chunk.
export function packBrandIcon(config: CompactBrandIconConfig) {
  return [
    config.nodes.map((node): PackedNode =>
      node[2].length ? node : [node[0], node[1]],
    ),
    config.strings,
    config.stringRefPrefix,
    config.namespaceIds,
    Object.entries(config.variants).map(([name, variant]): PackedVariant => {
      const entry: PackedVariant = [
        name,
        variant.children,
        variant.viewBox ?? null,
        variant.fill ?? null,
        variant.stroke ?? null,
      ];
      // A null in the middle preserves the position of subsequent fields.
      while (entry.at(-1) === null) entry.pop();
      return entry;
    }),
  ] as const;
}

export function unpackBrandIcon([
  packedNodes,
  strings,
  stringRefPrefix,
  namespaceIds,
  entries,
]: ReturnType<typeof packBrandIcon>): CompactBrandIconConfig {
  const nodes = packedNodes.map(([type, props, children = []]): CompactNode => [
    type,
    props,
    children,
  ]);
  const variants: Record<string, CompactVariant> = {};
  for (const [name, children, viewBox, fill, stroke] of entries) {
    variants[name] = {
      children,
      ...(viewBox == null ? {} : { viewBox }),
      ...(fill == null ? {} : { fill }),
      ...(stroke == null ? {} : { stroke }),
    };
  }
  return { nodes, strings, stringRefPrefix, namespaceIds, variants };
}

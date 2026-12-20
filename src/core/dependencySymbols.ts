export interface SymbolNode {
  readonly name: string;
  readonly children: readonly SymbolNode[];
}

const TABLE = /^\[?\s*(?:target\..*\.)?(dev-dependencies|dependencies)\s*\]?$/;

// The dependency names from the document symbols of Fracht.toml: the children of the tables
// [dependencies], [dev-dependencies] and their [target.'cfg(…)'] variants.
export function dependencyNames(symbols: readonly SymbolNode[]): string[] {
  const names = new Set<string>();
  const visit = (nodes: readonly SymbolNode[]): void => {
    for (const node of nodes) {
      if (TABLE.test(node.name.trim())) {
        for (const child of node.children) {
          names.add(child.name.trim());
        }
      } else {
        visit(node.children);
      }
    }
  };
  visit(symbols);
  return [...names].filter((name) => name !== '').sort();
}

// Document symbols as `vscode.executeDocumentSymbolProvider` returns them: a tree of DocumentSymbol,
// or a flat list of SymbolInformation whose containerName names the table.
export function readSymbols(value: unknown): SymbolNode[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const tree: SymbolNode[] = [];
  const containers = new Map<string, string[]>();
  const items: readonly unknown[] = value;
  for (const item of items) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const fields = new Map<string, unknown>(Object.entries(item));
    const name = fields.get('name');
    if (typeof name !== 'string') {
      continue;
    }
    const children = fields.get('children');
    const container = fields.get('containerName');
    if (Array.isArray(children)) {
      tree.push({ name, children: readSymbols(children) });
    } else if (typeof container === 'string' && container !== '') {
      containers.set(container, [...(containers.get(container) ?? []), name]);
    } else {
      tree.push({ name, children: [] });
    }
  }
  for (const [container, names] of containers) {
    tree.push({ name: container, children: names.map((name) => ({ name, children: [] })) });
  }
  return tree;
}

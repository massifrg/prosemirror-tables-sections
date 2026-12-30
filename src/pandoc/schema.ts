import { Node } from 'prosemirror-model';
import { TableNodes, TableNodesOptions, tableNodes } from '../schema';
import { MutableAttrs } from '../util';

/**
 * An alignment value supported by Pandoc table colspecs and cells.
 *
 * @public
 */
export type PandocAlignment =
  'AlignLeft' | 'AlignRight' | 'AlignCenter' | 'AlignDefault';

/**
 * A Pandoc table column specification.
 *
 * @public
 */
export type PandocColSpec = {
  alignment: PandocAlignment;
  colwidth: number;
};

/**
 * Options for creating node specs for Pandoc tables.
 *
 * @public
 */
export type PandocTableNodesOptions = Pick<
  TableNodesOptions,
  'cellContent' | 'tableGroup'
>;

const validAlignments: PandocAlignment[] = [
  'AlignLeft',
  'AlignRight',
  'AlignCenter',
  'AlignDefault',
];

export function isPandocAlignment(value: unknown): value is PandocAlignment {
  return validAlignments.indexOf(value as PandocAlignment) !== -1;
}

/**
 * Parse and validate a serialized Pandoc colspec array.
 *
 * @param value JSON-serialized array of Pandoc column specifications
 * @returns The validated column specifications
 * @public
 */
export function parsePandocColSpecs(value: string): PandocColSpec[] {
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) {
    throw new TypeError('Pandoc colspecs must be a JSON array');
  }
  return parsed.map((spec, index) => validateColSpec(spec, index));
}

/**
 * Return one valid colspec per table column, filling missing specs with defaults.
 *
 * @param value Column specifications to validate
 * @param columnCount Number of columns in the table
 * @returns One validated specification per column
 * @public
 */
export function normalizePandocColSpecs(
  value: unknown,
  columnCount: number,
): PandocColSpec[] {
  if (value != null && !Array.isArray(value)) {
    throw new TypeError('Pandoc colspecs must be an array');
  }
  const specs = (value || []) as unknown[];
  return Array.from({ length: columnCount }, (_, index) =>
    index < specs.length
      ? validateColSpec(specs[index], index)
      : { alignment: 'AlignDefault', colwidth: 0 },
  );
}

function validateColSpec(value: unknown, index: number): PandocColSpec {
  if (!value || typeof value !== 'object') {
    throw new TypeError(`Invalid Pandoc colspec at index ${index}`);
  }
  const spec = value as Record<string, unknown>;
  const alignment =
    spec.alignment == null
      ? 'AlignDefault'
      : isPandocAlignment(spec.alignment)
        ? spec.alignment
        : null;
  if (!alignment) {
    throw new RangeError(`Invalid Pandoc alignment at colspec index ${index}`);
  }
  const colwidth = spec.colwidth == null ? 0 : spec.colwidth;
  if (
    typeof colwidth !== 'number' ||
    !Number.isFinite(colwidth) ||
    colwidth < 0 ||
    colwidth > 1
  ) {
    throw new RangeError(`Invalid Pandoc colwidth at colspec index ${index}`);
  }
  return { alignment, colwidth };
}

function parseNonNegativeInteger(value: string | null, name: string): number {
  if (value == null || value === '') return 0;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new RangeError(`${name} must be a non-negative integer`);
  }
  return parsed;
}

/**
 * Create table node specs with Pandoc colspec and body header metadata.
 *
 * @param options Table node options
 * @returns Node specs for a Pandoc-compatible table
 * @public
 */
export function pandocTableNodes(options: PandocTableNodesOptions): TableNodes {
  const nodes = tableNodes({
    ...options,
    relativeColWidths: true,
    cellAttributes: {
      alignment: {
        default: null,
        getFromDOM(dom) {
          const value = dom.getAttribute('data-alignment');
          if (value == null || value === '') return null;
          if (!isPandocAlignment(value)) {
            throw new RangeError(`Invalid Pandoc cell alignment: ${value}`);
          }
          return value;
        },
        setDOMAttr(value, attrs: MutableAttrs) {
          if (value != null) {
            if (!isPandocAlignment(value)) {
              throw new RangeError(`Invalid Pandoc cell alignment: ${value}`);
            }
            attrs['data-alignment'] = value;
          }
        },
      },
    },
  });

  nodes.table = {
    ...nodes.table,
    attrs: {
      colspecs: { default: [] },
    },
    parseDOM: [
      {
        tag: 'table',
        getAttrs(dom) {
          if (typeof dom === 'string') return false;
          const serialized = dom.getAttribute('data-colspecs');
          return {
            colspecs: serialized ? parsePandocColSpecs(serialized) : [],
          };
        },
      },
    ],
    toDOM(node: Node) {
      return [
        'table',
        { 'data-colspecs': JSON.stringify(node.attrs.colspecs) },
        0,
      ];
    },
  };

  nodes.table_body = {
    ...nodes.table_body,
    attrs: {
      headerRows: { default: 0 },
      rowHeadColumns: { default: 0 },
    },
    parseDOM: [
      {
        tag: 'tbody',
        getAttrs(dom) {
          if (typeof dom === 'string') return false;
          return {
            headerRows: parseNonNegativeInteger(
              dom.getAttribute('data-header-rows'),
              'headerRows',
            ),
            rowHeadColumns: parseNonNegativeInteger(
              dom.getAttribute('data-row-head-columns'),
              'rowHeadColumns',
            ),
          };
        },
      },
    ],
    toDOM(node: Node) {
      return [
        'tbody',
        {
          'data-header-rows': node.attrs.headerRows,
          'data-row-head-columns': node.attrs.rowHeadColumns,
        },
        0,
      ];
    },
  };

  return nodes;
}

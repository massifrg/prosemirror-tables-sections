import { Node as ProsemirrorNode } from 'prosemirror-model';
import { EditorView, NodeView, ViewMutationRecord } from 'prosemirror-view';
import { getColgroup, getColgroupWidths } from '../tableview';
import { TableMap } from '../tablemap';
import {
  isPandocAlignment,
  normalizePandocColSpecs,
  PandocAlignment,
} from './schema';

// Rendered layout state must stay out of the ProseMirror document attributes.
const renderedTableWidths = new WeakMap<HTMLTableElement, number>();
const preservedTableWidths = new WeakSet<HTMLTableElement>();

/**
 * A node view that sizes columns from Pandoc's relative colspec widths.
 *
 * @public
 */
export class PandocTableView implements NodeView {
  public dom: HTMLDivElement;
  public contentDOM: HTMLTableElement;
  private resizeObserver: ResizeObserver;

  constructor(
    public node: ProsemirrorNode,
    public cellMinWidth: number,
    _view: EditorView,
    _getPos: () => number | undefined,
  ) {
    this.dom = document.createElement('div');
    this.dom.className = 'tableWrapper';
    this.contentDOM = document.createElement('table');
    this.contentDOM.style.tableLayout = 'fixed';
    this.dom.appendChild(this.contentDOM);
    updatePandocTableColumns(node, this.contentDOM, cellMinWidth);
    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === this.dom && entry.contentRect.width > 0) {
          const containerWidth = entry.contentRect.width;
          if (preservedTableWidths.has(this.contentDOM)) {
            updatePandocTableColumns(
              this.node,
              this.contentDOM,
              this.cellMinWidth,
              undefined,
              undefined,
              containerWidth,
            );
          } else {
            updatePandocTableColumns(
              this.node,
              this.contentDOM,
              this.cellMinWidth,
              containerWidth,
              undefined,
              containerWidth,
            );
          }
        }
      }
    });
    this.resizeObserver.observe(this.dom);
  }

  update(node: ProsemirrorNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    updatePandocTableColumns(
      node,
      this.contentDOM,
      this.cellMinWidth,
      undefined,
      undefined,
      this.dom.clientWidth || undefined,
    );
    return true;
  }

  ignoreMutation(record: ViewMutationRecord): boolean {
    return (
      record.target === this.contentDOM ||
      this.contentDOM.contains(record.target)
    );
  }

  destroy(): void {
    this.resizeObserver.disconnect();
  }
}

/**
 * Resolve a cell's effective alignment using its column and the plugin default.
 *
 * @param cellAlignment Alignment specified on the cell
 * @param columnAlignment Alignment specified in its column specification
 * @param defaultAlignment Fallback alignment for AlignDefault
 * @returns The effective cell alignment
 * @public
 */
export function resolvePandocCellAlignment(
  cellAlignment: unknown,
  columnAlignment: unknown,
  defaultAlignment: PandocAlignment,
): PandocAlignment {
  const cell = isPandocAlignment(cellAlignment)
    ? cellAlignment
    : 'AlignDefault';
  if (cell !== 'AlignDefault') return cell;

  const column = isPandocAlignment(columnAlignment)
    ? columnAlignment
    : 'AlignDefault';
  return column === 'AlignDefault' ? defaultAlignment : column;
}

/**
 * Update the node view's colgroup using Pandoc's relative widths. A zero width
 * shares the available space among automatic columns, subject to the minimum.
 *
 * @param node Pandoc table node
 * @param table Table element to update
 * @param defaultCellMinWidth Minimum width for automatic columns
 * @param availableWidth Optional width available to the table
 * @param widthOverrides Optional rendered widths for individual columns
 * @param maxWidth Optional maximum rendered table width
 * @public
 */
export function updatePandocTableColumns(
  node: ProsemirrorNode,
  table: HTMLTableElement,
  defaultCellMinWidth: number,
  availableWidth?: number,
  widthOverrides?: readonly number[],
  maxWidth?: number,
): void {
  const columnCount = TableMap.get(node).width;
  if (!columnCount) return;

  const colspecs = normalizePandocColSpecs(node.attrs.colspecs, columnCount);
  const tableWidth = positiveWidth(availableWidth)
    ? availableWidth
    : readTableWidth(table, defaultCellMinWidth, columnCount);
  const fixedShare = colspecs.reduce(
    (total, colspec) => total + colspec.colwidth,
    0,
  );
  const automaticCount = colspecs.reduce(
    (total, colspec) => total + Number(colspec.colwidth === 0),
    0,
  );
  const remainingShare = Math.max(0, 1 - fixedShare);
  const automaticWidth =
    automaticCount > 0 && remainingShare > 0
      ? (remainingShare * tableWidth) / automaticCount
      : defaultCellMinWidth;
  const requestedWidths = colspecs.map((colspec, index) =>
    widthOverrides?.[index] != null
      ? widthOverrides[index]
      : colspec.colwidth > 0
        ? colspec.colwidth * tableWidth
        : automaticWidth,
  );
  const requestedTotal = requestedWidths.reduce(
    (total, width) => total + width,
    0,
  );
  const scale =
    positiveWidth(maxWidth) && requestedTotal > maxWidth
      ? maxWidth / requestedTotal
      : 1;
  const widths = requestedWidths.map((width) => width * scale);
  const totalWidth = widths.reduce((total, width) => total + width, 0);
  const colgroup = getColgroup(table);
  let col = colgroup.firstElementChild as HTMLElement | null;
  for (const width of widths) {
    if (!col) {
      col = colgroup.appendChild(document.createElement('col'));
    }
    col.style.width = `${width}px`;
    col = col.nextElementSibling as HTMLElement | null;
  }
  while (col) {
    const next = col.nextElementSibling as HTMLElement | null;
    col.remove();
    col = next;
  }

  renderedTableWidths.set(table, totalWidth);
  table.style.width = `${totalWidth}px`;
  table.style.minWidth = '';
}

export function fitPandocTableViewToContainer(
  node: ProsemirrorNode,
  table: HTMLTableElement,
  containerWidth: number,
): boolean {
  const columnCount = TableMap.get(node).width;
  if (!columnCount || !positiveWidth(containerWidth)) return false;

  const currentWidths = getColgroupWidths(table).slice(0, columnCount);
  const currentTotal = sumWidths(currentWidths);
  const widths =
    currentWidths.length === columnCount && positiveWidth(currentTotal)
      ? currentWidths.map((width) => (width * containerWidth) / currentTotal)
      : Array(columnCount).fill(containerWidth / columnCount);

  preservedTableWidths.delete(table);
  updatePandocTableColumns(
    node,
    table,
    1,
    containerWidth,
    widths,
    containerWidth,
  );
  return true;
}

export function preservePandocTableWidth(table: HTMLTableElement): void {
  const width = parseFloat(table.style.width);
  if (positiveWidth(width)) renderedTableWidths.set(table, width);
  preservedTableWidths.add(table);
}

export type PandocResizedWidths = {
  widths: number[];
  tableWidth: number;
  constrainedColumns: boolean[];
};

export function resizePandocWidthsAtBoundary(
  widths: readonly number[],
  leftColumn: number,
  delta: number,
  minWidth: number,
): PandocResizedWidths {
  const resized = widths.slice();
  const rightColumn = leftColumn + 1;
  if (leftColumn < 0 || rightColumn >= resized.length) {
    return {
      widths: resized,
      tableWidth: sumWidths(resized),
      constrainedColumns: resized.map(() => false),
    };
  }

  const leftWidth = widths[leftColumn];
  const rightWidth = widths[rightColumn];
  const adjustedDelta = Math.max(
    minWidth - leftWidth,
    Math.min(delta, rightWidth - minWidth),
  );
  resized[leftColumn] = leftWidth + adjustedDelta;
  resized[rightColumn] = rightWidth - adjustedDelta;
  return {
    widths: resized,
    tableWidth: sumWidths(resized),
    constrainedColumns: resized.map(() => false),
  };
}

export function resizePandocWidthsAtTableEdge(
  widths: readonly number[],
  delta: number,
  minWidth: number,
  maxWidth?: number,
): PandocResizedWidths {
  const effectiveMinWidth =
    positiveWidth(maxWidth) && maxWidth < widths.length * minWidth
      ? maxWidth / widths.length
      : minWidth;
  const desiredWidth = Math.max(
    widths.length * effectiveMinWidth,
    sumWidths(widths) + delta,
  );
  const tableWidth = positiveWidth(maxWidth)
    ? Math.min(maxWidth, desiredWidth)
    : desiredWidth;
  let remainingWidth = tableWidth;
  let remainingWeight = sumWidths(widths);
  const resized = Array(widths.length).fill(0) as number[];
  const constrainedColumns = widths.map(() => false);
  let activeColumns = widths.map((_, index) => index);

  while (activeColumns.length) {
    const belowMin = activeColumns.filter(
      (index) =>
        (remainingWidth * widths[index]) / remainingWeight < effectiveMinWidth,
    );
    if (!belowMin.length) {
      for (const index of activeColumns) {
        resized[index] = (remainingWidth * widths[index]) / remainingWeight;
      }
      break;
    }

    for (const index of belowMin) {
      resized[index] = effectiveMinWidth;
      constrainedColumns[index] = true;
      remainingWidth -= effectiveMinWidth;
      remainingWeight -= widths[index];
    }
    activeColumns = activeColumns.filter(
      (index) => belowMin.indexOf(index) < 0,
    );
  }

  return {
    widths: resized,
    tableWidth: sumWidths(resized),
    constrainedColumns,
  };
}

function sumWidths(widths: readonly number[]): number {
  return widths.reduce((total, width) => total + width, 0);
}

function readTableWidth(
  table: HTMLTableElement,
  defaultCellMinWidth: number,
  columnCount: number,
): number {
  const storedWidth = renderedTableWidths.get(table) || 0;
  if (positiveWidth(storedWidth)) return storedWidth;

  const computedWidth = parseFloat(window.getComputedStyle(table).width);
  if (positiveWidth(computedWidth)) return computedWidth;

  const parentWidth = table.parentElement?.clientWidth || 0;
  if (positiveWidth(parentWidth)) return parentWidth;

  return defaultCellMinWidth * columnCount;
}

function positiveWidth(value: number | undefined): value is number {
  return value != null && Number.isFinite(value) && value > 0;
}

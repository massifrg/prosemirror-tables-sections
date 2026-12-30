import { Node as ProsemirrorNode } from 'prosemirror-model';
import { EditorState, Plugin, PluginKey, Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';
import { tableNodeTypes } from './schema';
import { TableMap } from './tablemap';
import { cellAround, pointsAtCell } from './util';
import { normalizePandocColSpecs, PandocAlignment } from './pandocschema';
import {
  PandocTableView,
  PandocResizedWidths,
  preservePandocTableWidth,
  resizePandocWidthsAtBoundary,
  resizePandocWidthsAtTableEdge,
  resolvePandocCellAlignment,
  updatePandocColumns,
} from './pandoctableview';
import { getColgroupWidths } from './tableview';

/**
 * @public
 */
export const pandocColumnResizingPluginKey = new PluginKey<PandocResizeState>(
  'pandocTableColumnResizing',
);

/**
 * @public
 */
export type PandocColumnResizingOptions = {
  handleWidth?: number;
  /**
   * Minimum width of a cell / column.
   */
  cellMinWidth?: number;
  /**
   * Minimum width used for columns with automatic widths.
   */
  defaultCellMinWidth?: number;
  lastColumnResizable?: boolean;
  /**
   * Alignment used when both the cell and its column use AlignDefault.
   */
  defaultAlignment?: PandocAlignment;
};

type ResizeAction = {
  setHandle?: number;
  setDragging?: PandocDragging | false;
};

type PandocDragging = {
  startX: number;
  startWidths: number[];
  column: number;
  rightEdge: boolean;
  maxWidth?: number;
};

class PandocResizeState {
  constructor(
    public activeHandle: number,
    public dragging: PandocDragging | false,
  ) {}

  apply(tr: Transaction): PandocResizeState {
    const action: ResizeAction = tr.getMeta(pandocColumnResizingPluginKey);
    if (action?.setHandle != null) {
      return new PandocResizeState(action.setHandle, false);
    }
    if (action?.setDragging !== undefined) {
      return new PandocResizeState(this.activeHandle, action.setDragging);
    }
    if (this.activeHandle > -1 && tr.docChanged) {
      let handle = tr.mapping.map(this.activeHandle, -1);
      if (!pointsAtCell(tr.doc.resolve(handle))) handle = -1;
      return new PandocResizeState(handle, this.dragging);
    }
    return this;
  }
}

/**
 * A column-resizing plugin for tables whose widths and alignments are stored
 * in Pandoc colspecs.
 *
 * @public
 */
export function pandocColumnResizing({
  handleWidth = 5,
  cellMinWidth = 25,
  defaultCellMinWidth = 100,
  lastColumnResizable = true,
  defaultAlignment = 'AlignLeft',
}: PandocColumnResizingOptions = {}): Plugin {
  const plugin = new Plugin<PandocResizeState>({
    key: pandocColumnResizingPluginKey,
    state: {
      init(_, state) {
        const nodeViews = plugin.spec?.props?.nodeViews;
        const tableName = tableNodeTypes(state.schema).table.name;
        if (nodeViews) {
          nodeViews[tableName] = (node, view, getPos) =>
            new PandocTableView(node, defaultCellMinWidth, view, getPos);
        }
        return new PandocResizeState(-1, false);
      },
      apply(tr, previous) {
        return previous.apply(tr);
      },
    },
    props: {
      attributes(state): Record<string, string> {
        const pluginState = pandocColumnResizingPluginKey.getState(state);
        return pluginState && pluginState.activeHandle > -1
          ? { class: 'resize-cursor' }
          : {};
      },
      handleDOMEvents: {
        mousemove(view, event) {
          handleMouseMove(view, event, handleWidth, lastColumnResizable);
        },
        mouseleave(view) {
          handleMouseLeave(view);
        },
        mousedown(view, event) {
          return handleMouseDown(
            view,
            event,
            cellMinWidth,
            defaultCellMinWidth,
          );
        },
      },
      decorations(state) {
        const pluginState = pandocColumnResizingPluginKey.getState(state);
        const alignments = pandocAlignmentDecorations(state, defaultAlignment);
        if (pluginState && pluginState.activeHandle > -1)
          return handleDecorations(state, pluginState).add(
            state.doc,
            alignments,
          );
        return DecorationSet.create(state.doc, alignments);
      },
      nodeViews: {},
    },
    appendTransaction(transactions, _oldState, state) {
      if (!transactions.some((transaction) => transaction.docChanged)) {
        return null;
      }
      const tr = state.tr;
      const types = tableNodeTypes(state.schema);
      state.doc.descendants((node, pos) => {
        if (node.type.spec.tableRole === 'table') {
          normalizeBodyHeaderCells(
            tr,
            node,
            pos,
            types.cell,
            types.header_cell,
          );
        }
        return true;
      });
      return tr.docChanged ? tr : null;
    },
  });
  return plugin;
}

function pandocAlignmentDecorations(
  state: EditorState,
  defaultAlignment: PandocAlignment,
): Decoration[] {
  const decorations: Decoration[] = [];
  state.doc.descendants((node, pos) => {
    if (node.type.spec.tableRole === 'table') {
      addTableAlignmentDecorations(decorations, node, pos, defaultAlignment);
    }
    return true;
  });
  return decorations;
}

function addTableAlignmentDecorations(
  decorations: Decoration[],
  table: ProsemirrorNode,
  tablePos: number,
  defaultAlignment: PandocAlignment,
): void {
  const map = TableMap.get(table);
  const colspecs = normalizePandocColSpecs(table.attrs.colspecs, map.width);
  const columnByCell = new Map<number, number>();
  for (let row = 0; row < map.height; row++) {
    for (let column = 0; column < map.width; column++) {
      const offset = map.map[row * map.width + column];
      if (offset >= 0 && !columnByCell.has(offset)) {
        columnByCell.set(offset, column);
      }
    }
  }

  let sectionOffset = 0;
  for (let sectionIndex = 0; sectionIndex < table.childCount; sectionIndex++) {
    const section = table.child(sectionIndex);
    const sectionRole = section.type.spec.tableRole;
    if (
      sectionRole === 'body' ||
      sectionRole === 'head' ||
      sectionRole === 'foot'
    ) {
      let rowOffset = sectionOffset + 1;
      for (let rowIndex = 0; rowIndex < section.childCount; rowIndex++) {
        const row = section.child(rowIndex);
        let cellOffset = rowOffset + 1;
        for (let cellIndex = 0; cellIndex < row.childCount; cellIndex++) {
          const cell = row.child(cellIndex);
          const role = cell.type.spec.tableRole;
          if (role === 'cell' || role === 'header_cell') {
            const startColumn = columnByCell.get(cellOffset);
            const alignment = resolvePandocCellAlignment(
              cell.attrs.alignment,
              startColumn == null
                ? undefined
                : colspecs[startColumn]?.alignment,
              defaultAlignment,
            );
            const textAlign = cssAlignment(alignment);
            if (textAlign) {
              const from = tablePos + 1 + cellOffset;
              decorations.push(
                Decoration.node(from, from + cell.nodeSize, {
                  style: `text-align: ${textAlign}`,
                }),
              );
            }
          }
          cellOffset += cell.nodeSize;
        }
        rowOffset += row.nodeSize;
      }
    }
    sectionOffset += section.nodeSize;
  }
}

function cssAlignment(alignment: PandocAlignment): string {
  switch (alignment) {
    case 'AlignLeft':
      return 'left';
    case 'AlignRight':
      return 'right';
    case 'AlignCenter':
      return 'center';
    default:
      return '';
  }
}

function normalizeBodyHeaderCells(
  tr: Transaction,
  table: ProsemirrorNode,
  tablePos: number,
  cellType: ProsemirrorNode['type'] | undefined,
  headerCellType: ProsemirrorNode['type'] | undefined,
): void {
  if (!cellType || !headerCellType) return;
  const map = TableMap.get(table);
  let sectionStartRow = 0;
  for (let sectionIndex = 0; sectionIndex < table.childCount; sectionIndex++) {
    const section = table.child(sectionIndex);
    const role = section.type.spec.tableRole;
    if (role === 'body') {
      const headerRows = Math.max(0, section.attrs.headerRows || 0);
      const rowHeadColumns = Math.max(0, section.attrs.rowHeadColumns || 0);
      const visited = new Set<number>();
      for (
        let row = sectionStartRow;
        row < sectionStartRow + section.childCount;
        row++
      ) {
        for (let column = 0; column < map.width; column++) {
          const offset = map.map[row * map.width + column];
          if (visited.has(offset)) continue;
          visited.add(offset);
          const rect = map.findCell(offset);
          if (rect.top < sectionStartRow) continue;

          const shouldBeHeader =
            rect.top < sectionStartRow + headerRows ||
            rect.left < rowHeadColumns;
          const cell = table.nodeAt(offset);
          if (!cell) continue;
          const targetType = shouldBeHeader ? headerCellType : cellType;
          if (cell.type !== targetType) {
            tr.setNodeMarkup(tablePos + 1 + offset, targetType, cell.attrs);
          }
        }
      }
    }
    if (role === 'body' || role === 'head' || role === 'foot') {
      sectionStartRow += section.childCount;
    }
  }
}

function handleMouseMove(
  view: EditorView,
  event: MouseEvent,
  handleWidth: number,
  lastColumnResizable: boolean,
): void {
  if (!view.editable) return;
  const pluginState = pandocColumnResizingPluginKey.getState(view.state);
  if (!pluginState || pluginState.dragging) return;

  const target = domCellAround(event.target as HTMLElement);
  let cell = -1;
  if (target) {
    const { left, right } = target.getBoundingClientRect();
    if (event.clientX - left <= handleWidth) {
      cell = edgeCell(view, event, 'left', handleWidth);
    } else if (right - event.clientX <= handleWidth) {
      cell = edgeCell(view, event, 'right', handleWidth);
    }
  }

  if (cell === pluginState.activeHandle) return;
  if (!lastColumnResizable && cell !== -1) {
    const $cell = view.state.doc.resolve(cell);
    const table = $cell.node(-2);
    const map = TableMap.get(table);
    const tableStart = $cell.start(-2);
    const col =
      map.colCount($cell.pos - tableStart) + $cell.nodeAfter!.attrs.colspan - 1;
    if (col === map.width - 1) return;
  }
  updateHandle(view, cell);
}

function handleMouseLeave(view: EditorView): void {
  if (!view.editable) return;
  const pluginState = pandocColumnResizingPluginKey.getState(view.state);
  if (pluginState && pluginState.activeHandle > -1 && !pluginState.dragging) {
    updateHandle(view, -1);
  }
}

function handleMouseDown(
  view: EditorView,
  event: MouseEvent,
  cellMinWidth: number,
  defaultCellMinWidth: number,
): boolean {
  if (!view.editable) return false;
  const pluginState = pandocColumnResizingPluginKey.getState(view.state);
  if (!pluginState || pluginState.activeHandle < 0 || pluginState.dragging) {
    return false;
  }

  const context = resizeContext(view, pluginState.activeHandle);
  if (!context || context.widths.length !== context.map.width) return false;
  view.dispatch(
    view.state.tr.setMeta(pandocColumnResizingPluginKey, {
      setDragging: {
        startX: event.clientX,
        startWidths: context.widths,
        column: context.column,
        rightEdge: context.column === context.map.width - 1,
        maxWidth: context.containerWidth,
      },
    } satisfies ResizeAction),
  );
  const win = view.dom.ownerDocument.defaultView ?? window;

  function finish(event: MouseEvent): void {
    win.removeEventListener('mouseup', finish);
    win.removeEventListener('mousemove', move);
    const current = pandocColumnResizingPluginKey.getState(view.state);
    if (current?.dragging) {
      const resized = resizedWidths(current.dragging, event, cellMinWidth);
      displayResizedWidths(
        view,
        current.activeHandle,
        resized,
        defaultCellMinWidth,
      );
      preserveCurrentTableWidth(view, current.activeHandle);
      updateColSpecWidths(
        view,
        current.activeHandle,
        current.dragging,
        resized,
      );
      view.dispatch(
        view.state.tr.setMeta(pandocColumnResizingPluginKey, {
          setDragging: false,
        } satisfies ResizeAction),
      );
    }
  }

  function move(event: MouseEvent): void {
    if (!event.which) return finish(event);
    const current = pandocColumnResizingPluginKey.getState(view.state);
    if (!current?.dragging) return;
    const resized = resizedWidths(current.dragging, event, cellMinWidth);
    displayResizedWidths(
      view,
      current.activeHandle,
      resized,
      defaultCellMinWidth,
    );
    if (current.dragging.rightEdge) {
      preserveCurrentTableWidth(view, current.activeHandle);
    }
  }

  const initialResize = resizedWidths(
    {
      startX: event.clientX,
      startWidths: context.widths,
      column: context.column,
      rightEdge: context.column === context.map.width - 1,
      maxWidth: context.containerWidth,
    },
    event,
    cellMinWidth,
  );
  displayResizedWidths(
    view,
    pluginState.activeHandle,
    initialResize,
    defaultCellMinWidth,
  );
  preserveCurrentTableWidth(view, pluginState.activeHandle);

  win.addEventListener('mouseup', finish);
  win.addEventListener('mousemove', move);
  event.preventDefault();
  return true;
}

function resizeContext(view: EditorView, cellPos: number) {
  const $cell = view.state.doc.resolve(cellPos);
  const table = $cell.node(-2);
  const map = TableMap.get(table);
  const tableStart = $cell.start(-2);
  const cell = $cell.nodeAfter!;
  const tableDOM = findTableDOM(view, tableStart);
  if (!tableDOM) return null;
  return {
    table,
    tableStart,
    tableDOM,
    map,
    column: map.colCount($cell.pos - tableStart) + cell.attrs.colspan - 1,
    widths: getColgroupWidths(tableDOM),
    containerWidth: getTableContainerWidth(tableDOM),
  };
}

function resizedWidths(
  dragging: PandocDragging,
  event: MouseEvent,
  cellMinWidth: number,
): PandocResizedWidths {
  const delta = event.clientX - dragging.startX;
  return dragging.rightEdge
    ? resizePandocWidthsAtTableEdge(
        dragging.startWidths,
        delta,
        cellMinWidth,
        dragging.maxWidth,
      )
    : resizePandocWidthsAtBoundary(
        dragging.startWidths,
        dragging.column,
        delta,
        cellMinWidth,
      );
}

function updateColSpecWidths(
  view: EditorView,
  cellPos: number,
  dragging: PandocDragging,
  resized: PandocResizedWidths,
): void {
  const context = resizeContext(view, cellPos);
  if (!context || !resized.tableWidth) return;

  const colspecs = normalizePandocColSpecs(
    context.table.attrs.colspecs,
    context.map.width,
  );
  if (
    dragging.rightEdge &&
    !resized.constrainedColumns.some((constrained) => constrained)
  ) {
    return;
  }
  const columns = dragging.rightEdge
    ? colspecs.map((colspec, index) =>
        colspec.colwidth > 0 || resized.constrainedColumns[index] ? index : -1,
      )
    : [dragging.column, dragging.column + 1];
  let changed = false;
  for (const index of columns) {
    if (index < 0 || index >= colspecs.length) continue;
    const colwidth = resized.widths[index] / resized.tableWidth;
    if (colspecs[index].colwidth !== colwidth) {
      colspecs[index] = { ...colspecs[index], colwidth };
      changed = true;
    }
  }
  if (changed) {
    view.dispatch(
      view.state.tr.setNodeAttribute(
        context.tableStart - 1,
        'colspecs',
        colspecs,
      ),
    );
  }
}

function displayResizedWidths(
  view: EditorView,
  cellPos: number,
  resized: PandocResizedWidths,
  defaultCellMinWidth: number,
): void {
  const context = resizeContext(view, cellPos);
  if (!context) return;
  updatePandocColumns(
    context.table,
    context.tableDOM,
    defaultCellMinWidth,
    resized.tableWidth,
    resized.widths,
    context.containerWidth,
  );
}

function preserveCurrentTableWidth(view: EditorView, cellPos: number): void {
  const context = resizeContext(view, cellPos);
  if (context) preservePandocTableWidth(context.tableDOM);
}

function findTableDOM(
  view: EditorView,
  tableContentStart: number,
): HTMLTableElement | null {
  let dom: Node | null = view.domAtPos(tableContentStart).node;
  while (dom && dom.nodeName !== 'TABLE') dom = dom.parentNode;
  return dom as HTMLTableElement | null;
}

function getTableContainerWidth(table: HTMLTableElement): number | undefined {
  const container = table.parentElement;
  if (!container) return undefined;
  const width =
    container.clientWidth || container.getBoundingClientRect().width;
  return width > 0 ? width : undefined;
}

function edgeCell(
  view: EditorView,
  event: MouseEvent,
  side: 'left' | 'right',
  handleWidth: number,
): number {
  const offset = side === 'right' ? -handleWidth : handleWidth;
  const found = view.posAtCoords({
    left: event.clientX + offset,
    top: event.clientY,
  });
  if (!found) return -1;
  const $cell = cellAround(view.state.doc.resolve(found.pos));
  if (!$cell) return -1;
  if (side === 'right') return $cell.pos;

  const map = TableMap.get($cell.node(-2));
  const start = $cell.start(-2);
  const index = map.map.indexOf($cell.pos - start);
  return index % map.width === 0 ? -1 : start + map.map[index - 1];
}

function domCellAround(target: HTMLElement | null): HTMLElement | null {
  while (target && target.nodeName !== 'TD' && target.nodeName !== 'TH') {
    target =
      target.classList && target.classList.contains('ProseMirror')
        ? null
        : (target.parentNode as HTMLElement);
  }
  return target;
}

function updateHandle(view: EditorView, value: number): void {
  view.dispatch(
    view.state.tr.setMeta(pandocColumnResizingPluginKey, {
      setHandle: value,
    } satisfies ResizeAction),
  );
}

function handleDecorations(
  state: EditorState,
  pluginState: PandocResizeState,
): DecorationSet {
  const $cell = state.doc.resolve(pluginState.activeHandle);
  const table = $cell.node(-2);
  if (!table) return DecorationSet.empty;

  const map = TableMap.get(table);
  const start = $cell.start(-2);
  const col = map.colCount($cell.pos - start) + $cell.nodeAfter!.attrs.colspan;
  const decorations: Decoration[] = [];
  for (let row = 0; row < map.height; row++) {
    const index = col + row * map.width - 1;
    if (
      (col === map.width || map.map[index] !== map.map[index + 1]) &&
      (row === 0 || map.map[index] !== map.map[index - map.width])
    ) {
      const cellPos = map.map[index];
      const cellNode = table.nodeAt(cellPos)!;
      const pos = start + cellPos + cellNode.nodeSize - 1;
      const dom = document.createElement('div');
      dom.className = 'column-resize-handle';
      if (pluginState.dragging) {
        decorations.push(
          Decoration.node(
            start + cellPos,
            start + cellPos + cellNode.nodeSize,
            {
              class: 'column-resize-dragging',
            },
          ),
        );
      }
      decorations.push(Decoration.widget(pos, dom));
    }
  }
  return DecorationSet.create(state.doc, decorations);
}

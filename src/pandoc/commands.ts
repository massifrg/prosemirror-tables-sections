import { Command, EditorState } from 'prosemirror-state';
import { CellSelection } from '../cellselection';
import { TableMap } from '../tablemap';
import { isInTable, selectionCell } from '../util';
import { normalizePandocColSpecs, PandocAlignment } from './schema';
import { fixPandocTable } from './tablefix';
import { fitPandocTableViewToContainer } from './tableview';

/**
 * Fit the current table's rendered width to its container without changing the
 * editor document.
 *
 * @returns A command that updates the table view when an editor view is given
 * @public
 */
export const fitPandocTableWidth: Command = (state, _dispatch, view) => {
  if (!isInTable(state)) return false;
  if (!view) return true;

  const cell = selectionCell(state);
  const table = cell.node(-2);
  const tablePos = cell.start(-2) - 1;
  const nodeDOM = view.nodeDOM(tablePos);
  const tableDOM =
    nodeDOM instanceof HTMLTableElement
      ? nodeDOM
      : nodeDOM instanceof HTMLElement
        ? nodeDOM.querySelector('table')
        : null;
  const container = tableDOM?.parentElement;
  if (!tableDOM || !container) return false;

  const containerWidth =
    container.clientWidth || container.getBoundingClientRect().width;
  return fitPandocTableViewToContainer(table, tableDOM, containerWidth);
};

/**
 * Set the alignment on the current cell or every cell in a cell selection.
 *
 * @param alignment Alignment to apply
 * @returns A command that returns false when the selection is outside a table
 *   or already has the requested alignment
 * @public
 */
export function setCellAlignment(alignment: PandocAlignment): Command {
  return (state, dispatch) => {
    if (!isInTable(state)) return false;
    const tr = state.tr;
    if (state.selection instanceof CellSelection) {
      state.selection.forEachCell((cell, pos) => {
        if (cell.attrs.alignment !== alignment) {
          tr.setNodeMarkup(pos, null, {
            ...cell.attrs,
            alignment,
          });
        }
      });
    } else {
      const cell = selectionCell(state);
      if (cell.nodeAfter!.attrs.alignment !== alignment) {
        tr.setNodeMarkup(cell.pos, null, {
          ...cell.nodeAfter!.attrs,
          alignment,
        });
      }
    }
    if (!tr.docChanged) return false;
    if (dispatch) dispatch(tr);
    return true;
  };
}

/**
 * Set the colspec alignment for the column or columns covered by the current
 * cell or cell selection.
 *
 * @param alignment Alignment to apply to the selected columns
 * @returns A command that updates the selected columns' colspecs
 * @public
 */
export function setColumnAlignment(alignment: PandocAlignment): Command {
  return (state, dispatch) => {
    if (!isInTable(state)) return false;
    const cell = selectionCell(state);
    const table = cell.node(-2);
    const tableStart = cell.start(-2);
    const map = TableMap.get(table);
    let rect = map.findCell(cell.pos - tableStart);
    if (state.selection instanceof CellSelection) {
      rect = map.rectBetween(
        state.selection.$anchorCell.pos - tableStart,
        state.selection.$headCell.pos - tableStart,
      );
    }

    const colspecs = normalizePandocColSpecs(table.attrs.colspecs, map.width);
    let changed = false;
    for (let column = rect.left; column < rect.right; column++) {
      if (colspecs[column].alignment !== alignment) {
        colspecs[column] = { ...colspecs[column], alignment };
        changed = true;
      }
    }
    if (!changed) return false;
    if (dispatch) {
      dispatch(state.tr.setNodeAttribute(tableStart - 1, 'colspecs', colspecs));
    }
    return true;
  };
}

/**
 * Set Pandoc column widths as fractions of the rendered table width.
 *
 * @param relativeWidths Relative widths to apply, starting at the first column
 * @returns A command that updates the current table's column specifications
 * @public
 */
export function setRelativeColumnWidths(relativeWidths: number[]): Command {
  return (state, dispatch) => {
    if (!isInTable(state)) return false;
    const cell = selectionCell(state);
    const table = cell.node(-2);
    const tableStart = cell.start(-2);
    const colspecs = normalizePandocColSpecs(
      table.attrs.colspecs,
      TableMap.get(table).width,
    );
    let changed = false;
    relativeWidths.slice(0, colspecs.length).forEach((colwidth, column) => {
      if (colspecs[column].colwidth !== colwidth) {
        colspecs[column] = { ...colspecs[column], colwidth };
        changed = true;
      }
    });
    if (!changed) return false;
    if (dispatch) {
      dispatch(state.tr.setNodeAttribute(tableStart - 1, 'colspecs', colspecs));
    }
    return true;
  };
}

function changeTableBodyHeaderCount(
  attribute: 'headerRows' | 'rowHeadColumns',
  amount: -1 | 1,
): Command {
  return (state, dispatch) => {
    const context = selectedTableBody(state);
    if (!context) return false;
    const max =
      attribute === 'headerRows'
        ? context.body.childCount
        : TableMap.get(context.table).width;
    const current = context.body.attrs[attribute];
    if (
      typeof current !== 'number' ||
      !Number.isInteger(current) ||
      current < 0 ||
      current > max ||
      (amount < 0 && current === 0) ||
      (amount > 0 && current === max)
    ) {
      return false;
    }

    return setTableBodyHeaderCount(attribute, current + amount)(
      state,
      dispatch,
    );
  };
}

function selectedTableBody(state: EditorState) {
  const $head = state.selection.$head;
  for (let bodyDepth = $head.depth; bodyDepth > 0; bodyDepth--) {
    const body = $head.node(bodyDepth);
    if (body.type.spec.tableRole !== 'body') continue;
    for (let tableDepth = bodyDepth - 1; tableDepth > 0; tableDepth--) {
      const table = $head.node(tableDepth);
      if (table.type.spec.tableRole === 'table') {
        return {
          body,
          bodyPos: $head.before(bodyDepth),
          table,
          tablePos: $head.before(tableDepth),
        };
      }
    }
    return null;
  }
  return null;
}

function setTableBodyHeaderCount(
  attribute: 'headerRows' | 'rowHeadColumns',
  value: number,
): Command {
  return (state, dispatch) => {
    const context = selectedTableBody(state);
    if (!context) return false;
    const max =
      attribute === 'headerRows'
        ? context.body.childCount
        : TableMap.get(context.table).width;
    if (
      !Number.isInteger(value) ||
      value < 0 ||
      value > max ||
      context.body.attrs[attribute] === value
    ) {
      return false;
    }

    const tr = state.tr.setNodeAttribute(context.bodyPos, attribute, value);
    const updatedTable = tr.doc.nodeAt(context.tablePos);
    if (!updatedTable) throw new RangeError('No table found');
    const fixed = fixPandocTable(state, updatedTable, context.tablePos, tr);
    if (dispatch) dispatch(fixed || tr);
    return true;
  };
}

/**
 * Set the number of header rows in the body containing the selection.
 *
 * @param count Header row count, from zero through the body's row count
 * @returns A command that also fixes cell types to match the new count
 * @public
 */
export function setTableBodyHeadRows(count: number): Command {
  return setTableBodyHeaderCount('headerRows', count);
}

/**
 * Set the number of row-head columns in the body containing the selection.
 *
 * @param count Row-head column count, from zero through the table's column count
 * @returns A command that also fixes cell types to match the new count
 * @public
 */
export function setTableBodyRowHeadColumns(count: number): Command {
  return setTableBodyHeaderCount('rowHeadColumns', count);
}

/**
 * Increase the header row count on the body containing the selection.
 *
 * @public
 */
export const increaseTableBodyHeaderRows = changeTableBodyHeaderCount(
  'headerRows',
  1,
);
/**
 * Decrease the header row count on the body containing the selection.
 *
 * @public
 */
export const decreaseTableBodyHeaderRows = changeTableBodyHeaderCount(
  'headerRows',
  -1,
);
/**
 * Increase the row-head column count on the body containing the selection.
 *
 * @public
 */
export const increaseTableBodyRowHeadColumns = changeTableBodyHeaderCount(
  'rowHeadColumns',
  1,
);
/**
 * Decrease the row-head column count on the body containing the selection.
 *
 * @public
 */
export const decreaseTableBodyRowHeadColumns = changeTableBodyHeaderCount(
  'rowHeadColumns',
  -1,
);

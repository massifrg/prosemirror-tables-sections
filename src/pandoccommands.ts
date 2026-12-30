import { Command, EditorState } from 'prosemirror-state';
import { CellSelection } from './cellselection';
import { TableMap } from './tablemap';
import { isInTable, selectionCell } from './util';
import { normalizePandocColSpecs, PandocAlignment } from './pandocschema';
import { fixPandocTable } from './pandocfix';

/**
 * Set the alignment on the current cell or every cell in a cell selection.
 */
export function setPandocCellAlignment(alignment: PandocAlignment): Command {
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
 */
export function setPandocColumnAlignment(alignment: PandocAlignment): Command {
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
 */
export function setPandocRelativeColumnWidths(
  relativeWidths: number[],
): Command {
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

function changePandocBodyHeaderCount(
  attribute: 'headerRows' | 'rowHeadColumns',
  amount: -1 | 1,
): Command {
  return (state, dispatch) => {
    const context = selectedPandocBody(state);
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

    return setPandocBodyHeaderCount(attribute, current + amount)(
      state,
      dispatch,
    );
  };
}

function selectedPandocBody(state: EditorState) {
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

function setPandocBodyHeaderCount(
  attribute: 'headerRows' | 'rowHeadColumns',
  value: number,
): Command {
  return (state, dispatch) => {
    const context = selectedPandocBody(state);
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

export function setHeadRows(count: number): Command {
  return setPandocBodyHeaderCount('headerRows', count);
}

export function setRowHeadColumns(count: number): Command {
  return setPandocBodyHeaderCount('rowHeadColumns', count);
}

export const increasePandocBodyHeaderRows = changePandocBodyHeaderCount(
  'headerRows',
  1,
);
export const decreasePandocBodyHeaderRows = changePandocBodyHeaderCount(
  'headerRows',
  -1,
);
export const increasePandocBodyRowHeadColumns = changePandocBodyHeaderCount(
  'rowHeadColumns',
  1,
);
export const decreasePandocBodyRowHeadColumns = changePandocBodyHeaderCount(
  'rowHeadColumns',
  -1,
);

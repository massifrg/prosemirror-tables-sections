import { Command } from 'prosemirror-state';
import { CellSelection } from './cellselection';
import { TableMap } from './tablemap';
import { isInTable, selectionCell } from './util';
import { normalizePandocColSpecs, PandocAlignment } from './pandocschema';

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

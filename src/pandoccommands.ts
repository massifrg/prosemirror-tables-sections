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

/**
 * Set Pandoc column widths to the proportions currently rendered by the
 * browser. A column selection limits the update to the selected columns.
 */
export const setPandocComputedStyleColumnWidths: Command = (
  state,
  dispatch,
  view,
) => {
  if (!isInTable(state)) return false;
  if (!dispatch || !view) return true;

  const cell = selectionCell(state);
  const table = cell.node(-2);
  const tableStart = cell.start(-2);
  const map = TableMap.get(table);
  const selectedRect =
    state.selection instanceof CellSelection && state.selection.isColSelection()
      ? map.rectBetween(
          state.selection.$anchorCell.pos - tableStart,
          state.selection.$headCell.pos - tableStart,
        )
      : { left: 0, right: map.width };
  const tableDOM = view
    .nodeDOM(cell.pos)
    ?.parentElement?.closest('table') as HTMLTableElement | null;
  if (!tableDOM) return false;
  const tableWidth = parseFloat(window.getComputedStyle(tableDOM).width);
  if (!Number.isFinite(tableWidth) || tableWidth <= 0) return false;

  const widths: (number | null)[] = Array(map.width).fill(null);
  const seen = new Set<number>();
  for (let row = 0; row < map.height; row++) {
    for (let column = 0; column < map.width; column++) {
      const offset = map.map[row * map.width + column];
      if (seen.has(offset)) continue;
      seen.add(offset);
      const node = table.nodeAt(offset);
      const cellDOM = view.nodeDOM(tableStart + offset) as HTMLElement | null;
      if (!node || !cellDOM) continue;
      const cellWidth = parseFloat(window.getComputedStyle(cellDOM).width);
      if (!Number.isFinite(cellWidth) || cellWidth <= 0) continue;
      const widthPerColumn = cellWidth / node.attrs.colspan;
      for (
        let col = column;
        col < Math.min(column + node.attrs.colspan, map.width);
        col++
      ) {
        if (col >= selectedRect.left && col < selectedRect.right) {
          widths[col] = widthPerColumn;
        }
      }
    }
  }

  const colspecs = normalizePandocColSpecs(table.attrs.colspecs, map.width);
  let changed = false;
  for (let column = selectedRect.left; column < selectedRect.right; column++) {
    const width = widths[column];
    if (width == null) continue;
    const colwidth = width / tableWidth;
    if (colspecs[column].colwidth !== colwidth) {
      colspecs[column] = { ...colspecs[column], colwidth };
      changed = true;
    }
  }
  if (!changed) return false;
  dispatch(state.tr.setNodeAttribute(tableStart - 1, 'colspecs', colspecs));
  return true;
};

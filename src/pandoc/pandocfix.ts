import { Node } from 'prosemirror-model';
import { EditorState, Transaction } from 'prosemirror-state';
import { fixTable } from '../fixtables';
import { tableNodeTypes } from '../schema';
import { TableMap } from '../tablemap';

/**
 * Fix a Pandoc table's structure and normalize its body header cell types.
 *
 * @param state Current editor state
 * @param table Table node to fix
 * @param tablePos Position of the table node in the document
 * @param tr Optional transaction to apply the fixes to
 * @returns The updated transaction, or undefined if no changes were needed
 * @public
 */
export function fixPandocTable(
  state: EditorState,
  table: Node,
  tablePos: number,
  tr?: Transaction,
): Transaction | undefined {
  const transaction = tr || state.tr;
  fixTable(state, table, tablePos, transaction);
  const mappedTablePos = transaction.mapping.map(tablePos, -1);
  const fixedTable = transaction.doc.nodeAt(mappedTablePos);
  if (fixedTable) {
    const types = tableNodeTypes(state.schema);
    normalizePandocBodyHeaderCells(
      transaction,
      fixedTable,
      mappedTablePos,
      types.cell,
      types.header_cell,
    );
  }
  return transaction.docChanged ? transaction : undefined;
}

export function normalizePandocBodyHeaderCells(
  tr: Transaction,
  table: Node,
  tablePos: number,
  cellType: Node['type'] | undefined,
  headerCellType: Node['type'] | undefined,
): void {
  if (!cellType || !headerCellType) return;
  const map = TableMap.get(table);
  let sectionStartRow = 0;
  for (let sectionIndex = 0; sectionIndex < table.childCount; sectionIndex++) {
    const section = table.child(sectionIndex);
    const role = section.type.spec.tableRole;
    if (role === 'head' || role === 'foot') {
      const visited = new Set<number>();
      for (let row = 0; row < section.childCount; row++) {
        for (let column = 0; column < map.width; column++) {
          const offset = map.map[(sectionStartRow + row) * map.width + column];
          if (offset < 0 || visited.has(offset)) continue;
          visited.add(offset);
          const cell = table.nodeAt(offset);
          if (cell && cell.type !== headerCellType) {
            tr.setNodeMarkup(tablePos + 1 + offset, headerCellType, cell.attrs);
          }
        }
      }
    } else if (role === 'body') {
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
          if (offset < 0 || visited.has(offset)) continue;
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

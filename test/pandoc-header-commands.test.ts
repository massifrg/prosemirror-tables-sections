import ist from 'ist';
import { Schema } from 'prosemirror-model';
import { schema as baseSchema } from 'prosemirror-schema-basic';
import { EditorState, TextSelection, Transaction } from 'prosemirror-state';
import { describe, it } from 'vitest';
import {
  decreasePandocBodyHeaderRows,
  decreasePandocBodyRowHeadColumns,
  increasePandocBodyHeaderRows,
  increasePandocBodyRowHeadColumns,
  setHeadRows,
  setRowHeadColumns,
} from '../src/pandoc/pandoccommands';
import { fixPandocTable } from '../src/pandoc/pandocfix';
import { pandocTableNodes } from '../src/pandoc/pandocschema';
import { TableMap } from '../src/tablemap';

const schema = new Schema({
  nodes: baseSchema.spec.nodes.append(
    pandocTableNodes({
      tableGroup: 'block',
      cellContent: 'block+',
    }),
  ),
  marks: baseSchema.spec.marks,
});

function makeDocument(headerRows = 0, rowHeadColumns = 0) {
  const paragraph = schema.nodes.paragraph.create(null, schema.text('cell'));
  const rows = Array.from({ length: 3 }, () =>
    schema.nodes.table_row.create(
      null,
      Array.from({ length: 3 }, () =>
        schema.nodes.table_cell.create(null, paragraph),
      ),
    ),
  );
  const body = schema.nodes.table_body.create(
    { headerRows, rowHeadColumns },
    rows,
  );
  const table = schema.nodes.table.create(
    {
      colspecs: Array.from({ length: 3 }, () => ({
        alignment: 'AlignDefault',
        colwidth: 0,
      })),
    },
    body,
  );
  return schema.nodes.doc.create(null, table);
}

function runCommand(
  state: EditorState,
  command: typeof increasePandocBodyHeaderRows,
): Transaction {
  let transaction: Transaction | undefined;
  ist(
    command(state, (tr) => {
      transaction = tr;
    }),
    true,
  );
  if (!transaction) throw new Error('Expected the command to dispatch');
  return transaction;
}

function stateInFirstCell(headerRows = 0, rowHeadColumns = 0): EditorState {
  const doc = makeDocument(headerRows, rowHeadColumns);
  const map = TableMap.get(doc.firstChild!);
  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, 1 + map.map[0] + 2),
  });
}

function stateInNestedTable(): EditorState {
  const outerParagraph = schema.nodes.paragraph.create(
    null,
    schema.text('outer'),
  );
  const innerParagraph = schema.nodes.paragraph.create(
    null,
    schema.text('nested'),
  );
  const innerRows = Array.from({ length: 2 }, () =>
    schema.nodes.table_row.create(
      null,
      Array.from({ length: 3 }, () =>
        schema.nodes.table_cell.create(null, innerParagraph),
      ),
    ),
  );
  const innerBody = schema.nodes.table_body.create(null, innerRows);
  const innerTable = schema.nodes.table.create(
    {
      colspecs: Array.from({ length: 3 }, () => ({
        alignment: 'AlignDefault',
        colwidth: 0,
      })),
    },
    innerBody,
  );
  const outerCell = schema.nodes.table_cell.create(null, [
    outerParagraph,
    innerTable,
  ]);
  const outerRow = schema.nodes.table_row.create(null, outerCell);
  const outerBody = schema.nodes.table_body.create(null, outerRow);
  const outerTable = schema.nodes.table.create(
    { colspecs: [{ alignment: 'AlignDefault', colwidth: 0 }] },
    outerBody,
  );
  const doc = schema.nodes.doc.create(null, outerTable);
  let textPos = -1;
  doc.descendants((node, pos) => {
    if (node.isText && node.text === 'nested') textPos = pos;
  });
  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, textPos + 1),
  });
}

describe('Pandoc body header commands', () => {
  it('converts table head and foot cells to header cells', () => {
    const paragraph = schema.nodes.paragraph.create(null, schema.text('cell'));
    const row = () =>
      schema.nodes.table_row.create(
        null,
        Array.from({ length: 3 }, () =>
          schema.nodes.table_cell.create(null, paragraph),
        ),
      );
    const head = schema.nodes.table_head.create(null, row());
    const body = schema.nodes.table_body.create(null, row());
    const foot = schema.nodes.table_foot.create(null, row());
    const table = schema.nodes.table.create(
      {
        colspecs: Array.from({ length: 3 }, () => ({
          alignment: 'AlignDefault',
          colwidth: 0,
        })),
      },
      [head, body, foot],
    );
    const doc = schema.nodes.doc.create(null, table);
    const state = EditorState.create({ doc });
    const fixed = fixPandocTable(state, table, 0);

    if (!fixed) throw new Error('Expected the Pandoc table fix to dispatch');
    const resultTable = fixed.doc.firstChild!;

    ist(
      resultTable.child(0).firstChild!.firstChild!.type.spec.tableRole,
      'header_cell',
    );
    ist(
      resultTable.child(1).firstChild!.firstChild!.type.spec.tableRole,
      'cell',
    );
    ist(
      resultTable.child(2).firstChild!.firstChild!.type.spec.tableRole,
      'header_cell',
    );
  });

  it('updates headerRows and normalizes every cell in the affected body', () => {
    const state = stateInFirstCell();
    const result = runCommand(state, increasePandocBodyHeaderRows);
    const body = result.doc.firstChild!.firstChild!;

    ist(body.attrs.headerRows, 1);
    ist(body.child(0).child(0).type.spec.tableRole, 'header_cell');
    ist(body.child(0).child(2).type.spec.tableRole, 'header_cell');
    ist(body.child(1).child(0).type.spec.tableRole, 'cell');

    const decreased = runCommand(
      state.apply(result),
      decreasePandocBodyHeaderRows,
    );
    ist(decreased.doc.firstChild!.firstChild!.attrs.headerRows, 0);
    ist(
      decreased.doc.firstChild!.firstChild!.child(0).child(0).type.spec
        .tableRole,
      'cell',
    );
  });

  it('updates rowHeadColumns for the remainder rows and normalizes cell roles', () => {
    const state = stateInFirstCell(1);
    const result = runCommand(state, increasePandocBodyRowHeadColumns);
    const body = result.doc.firstChild!.firstChild!;

    ist(body.attrs.rowHeadColumns, 1);
    ist(body.child(0).child(1).type.spec.tableRole, 'header_cell');
    ist(body.child(1).child(0).type.spec.tableRole, 'header_cell');
    ist(body.child(1).child(1).type.spec.tableRole, 'cell');

    const decreased = runCommand(
      state.apply(result),
      decreasePandocBodyRowHeadColumns,
    );
    ist(decreased.doc.firstChild!.firstChild!.attrs.rowHeadColumns, 0);
    ist(
      decreased.doc.firstChild!.firstChild!.child(1).child(0).type.spec
        .tableRole,
      'cell',
    );
  });

  it('does not increase header counts beyond the body dimensions', () => {
    const state = stateInFirstCell(3, 3);

    ist(increasePandocBodyHeaderRows(state), false);
    ist(increasePandocBodyRowHeadColumns(state), false);
  });

  it('rejects setter values outside the body dimensions', () => {
    const state = stateInFirstCell();

    ist(setHeadRows(-1)(state), false);
    ist(setHeadRows(4)(state), false);
    ist(setRowHeadColumns(-1)(state), false);
    ist(setRowHeadColumns(4)(state), false);
    ist(decreasePandocBodyHeaderRows(state), false);
    ist(decreasePandocBodyRowHeadColumns(state), false);
  });

  it('sets the requested body header counts and normalizes its cells', () => {
    const state = stateInFirstCell();
    const headerRows = runCommand(state, setHeadRows(2));
    const headerRowsBody = headerRows.doc.firstChild!.firstChild!;

    ist(headerRowsBody.attrs.headerRows, 2);
    ist(headerRowsBody.child(1).child(2).type.spec.tableRole, 'header_cell');
    ist(headerRowsBody.child(2).child(0).type.spec.tableRole, 'cell');

    const rowHeadColumns = runCommand(
      state.apply(headerRows),
      setRowHeadColumns(2),
    );
    const rowHeadColumnsBody = rowHeadColumns.doc.firstChild!.firstChild!;

    ist(rowHeadColumnsBody.attrs.rowHeadColumns, 2);
    ist(
      rowHeadColumnsBody.child(2).child(1).type.spec.tableRole,
      'header_cell',
    );
    ist(rowHeadColumnsBody.child(2).child(2).type.spec.tableRole, 'cell');
  });

  it('sets attributes on the innermost body containing the selection', () => {
    const state = stateInNestedTable();
    const result = runCommand(state, setRowHeadColumns(2));
    const outerTable = result.doc.firstChild!;
    const outerBody = outerTable.firstChild!;
    const innerTable = outerBody.firstChild!.firstChild!.child(1);
    const innerBody = innerTable.firstChild!;

    ist(outerBody.attrs.rowHeadColumns, 0);
    ist(innerBody.attrs.rowHeadColumns, 2);
    ist(innerBody.child(1).child(1).type.spec.tableRole, 'header_cell');
    ist(innerBody.child(1).child(2).type.spec.tableRole, 'cell');
  });
});

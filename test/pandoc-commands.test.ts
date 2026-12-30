import ist from 'ist';
import { Schema } from 'prosemirror-model';
import { schema as baseSchema } from 'prosemirror-schema-basic';
import { EditorState, TextSelection, Transaction } from 'prosemirror-state';
import { describe, it } from 'vitest';
import { CellSelection } from '../src/cellselection';
import { TableMap } from '../src/tablemap';
import {
  setPandocCellAlignment,
  setPandocColumnAlignment,
} from '../src/pandoc/pandoccommands';
import { pandocTableNodes } from '../src/pandoc/pandocschema';

const schema = new Schema({
  nodes: baseSchema.spec.nodes.append(
    pandocTableNodes({
      tableGroup: 'block',
      cellContent: 'block+',
    }),
  ),
  marks: baseSchema.spec.marks,
});

function makeDocument() {
  const paragraph = schema.nodes.paragraph.create(null, schema.text('cell'));
  const row = schema.nodes.table_row.create(
    null,
    Array.from({ length: 3 }, () =>
      schema.nodes.table_cell.create(null, paragraph),
    ),
  );
  const body = schema.nodes.table_body.create(null, row);
  const colspecs = Array.from({ length: 3 }, () => ({
    alignment: 'AlignDefault',
    colwidth: 0,
  }));
  const table = schema.nodes.table.create({ colspecs }, body);
  return schema.nodes.doc.create(null, table);
}

function cellPositions(doc: ReturnType<typeof makeDocument>): number[] {
  const table = doc.firstChild!;
  const map = TableMap.get(table);
  return Array.from({ length: map.width }, (_, column) => 1 + map.map[column]);
}

describe('Pandoc alignment commands', () => {
  it('updates only the current column colspec', () => {
    const doc = makeDocument();
    const positions = cellPositions(doc);
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, positions[1] + 2),
    });
    let transaction: Transaction | undefined;

    ist(
      setPandocColumnAlignment('AlignRight')(state, (tr) => {
        transaction = tr;
      }),
      true,
    );
    if (!transaction)
      throw new Error('Expected the column command to dispatch');
    const updatedSpecs = transaction.doc.firstChild!.attrs.colspecs;

    ist(updatedSpecs[0].alignment, 'AlignDefault');
    ist(updatedSpecs[1].alignment, 'AlignRight');
    ist(updatedSpecs[2].alignment, 'AlignDefault');
  });

  it('updates alignment on all selected cells', () => {
    const doc = makeDocument();
    const positions = cellPositions(doc);
    const selection = CellSelection.create(doc, positions[0], positions[1]);
    const state = EditorState.create({ doc, selection });
    let transaction: Transaction | undefined;

    ist(
      setPandocCellAlignment('AlignCenter')(state, (tr) => {
        transaction = tr;
      }),
      true,
    );
    if (!transaction) throw new Error('Expected the cell command to dispatch');
    const row = transaction.doc.firstChild!.firstChild!.firstChild!;

    ist(row.child(0).attrs.alignment, 'AlignCenter');
    ist(row.child(1).attrs.alignment, 'AlignCenter');
    ist(row.child(2).attrs.alignment, null);
  });
});

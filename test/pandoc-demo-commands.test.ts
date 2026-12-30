import ist from 'ist';
import { Schema } from 'prosemirror-model';
import { schema as baseSchema } from 'prosemirror-schema-basic';
import { EditorState, TextSelection, Transaction } from 'prosemirror-state';
import { describe, it } from 'vitest';
import { TableMap } from '../src/tablemap';
import { setPandocRelativeColumnWidths } from '../src/pandoc/pandoccommands';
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
  const table = schema.nodes.table.create(
    {
      colspecs: [
        { alignment: 'AlignLeft', colwidth: 0 },
        { alignment: 'AlignDefault', colwidth: 0 },
        { alignment: 'AlignRight', colwidth: 0 },
      ],
    },
    body,
  );
  return schema.nodes.doc.create(null, table);
}

describe('Pandoc demo width commands', () => {
  it('sets relative widths without changing column alignment', () => {
    const doc = makeDocument();
    const table = doc.firstChild!;
    const map = TableMap.get(table);
    const cellPos = 1 + map.map[0];
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, cellPos + 2),
    });
    let transaction: Transaction | undefined;

    ist(
      setPandocRelativeColumnWidths([0.2, 0.6, 0.2])(state, (tr) => {
        transaction = tr;
      }),
      true,
    );
    if (!transaction)
      throw new Error('Expected the relative-width command to dispatch');
    const specs = transaction.doc.firstChild!.attrs.colspecs;

    ist(specs[0].colwidth, 0.2);
    ist(specs[1].colwidth, 0.6);
    ist(specs[2].colwidth, 0.2);
    ist(specs[0].alignment, 'AlignLeft');
    ist(specs[1].alignment, 'AlignDefault');
    ist(specs[2].alignment, 'AlignRight');
  });
});

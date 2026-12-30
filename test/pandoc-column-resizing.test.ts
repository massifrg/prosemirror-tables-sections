import ist from 'ist';
import { DOMParser, DOMSerializer, Schema } from 'prosemirror-model';
import { schema as baseSchema } from 'prosemirror-schema-basic';
import { EditorState } from 'prosemirror-state';
import { describe, it, expect } from 'vitest';
import { pandocColumnResizing } from '../src/pandoc/pandoccolumnresizing';
import { TableMap } from '../src/tablemap';
import {
  normalizePandocColSpecs,
  pandocTableNodes,
  parsePandocColSpecs,
} from '../src/pandoc/pandocschema';
import {
  resizePandocWidthsAtBoundary,
  resizePandocWidthsAtTableEdge,
  resolvePandocCellAlignment,
  updatePandocColumns,
} from '../src/pandoc/pandoctableview';

const schema = new Schema({
  nodes: baseSchema.spec.nodes.append(
    pandocTableNodes({
      tableGroup: 'block',
      cellContent: 'block+',
    }),
  ),
  marks: baseSchema.spec.marks,
});

function makeTable(colspecs: unknown[]) {
  const paragraph = schema.nodes.paragraph.create(null, schema.text('cell'));
  const cells = colspecs.map(() =>
    schema.nodes.table_cell.create(null, paragraph),
  );
  const row = schema.nodes.table_row.create(null, cells);
  const body = schema.nodes.table_body.create(null, row);
  return schema.nodes.table.create({ colspecs }, body);
}

describe('Pandoc table schema', () => {
  it('parses and serializes colspecs, body metadata, and cell alignment', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <table>
        <tbody data-header-rows="1" data-row-head-columns="2">
          <tr>
            <th data-alignment="AlignRight"><p>value</p></th>
          </tr>
        </tbody>
      </table>
    `;
    const tableElement = root.querySelector('table')!;
    const colspecs = [
      { alignment: 'AlignRight', colwidth: 0.4 },
      { alignment: 'AlignDefault', colwidth: 0.6 },
    ];
    tableElement.setAttribute('data-colspecs', JSON.stringify(colspecs));

    const doc = DOMParser.fromSchema(schema).parse(root);
    const table = doc.firstChild!;
    const body = table.firstChild!;
    const cell = body.firstChild!.firstChild!;

    ist(table.attrs.colspecs[0].alignment, 'AlignRight');
    ist(table.attrs.colspecs[1].colwidth, 0.6);
    ist(body.attrs.headerRows, 1);
    ist(body.attrs.rowHeadColumns, 2);
    ist(cell.attrs.alignment, 'AlignRight');
    ist('colwidth' in cell.attrs, false);

    const serialized = DOMSerializer.fromSchema(schema).serializeNode(
      table,
    ) as HTMLElement;
    ist(serialized.getAttribute('data-colspecs'), JSON.stringify(colspecs));
    ist(
      serialized.querySelector('tbody')!.getAttribute('data-header-rows'),
      '1',
    );
    ist(
      serialized.querySelector('tbody')!.getAttribute('data-row-head-columns'),
      '2',
    );
    ist(
      serialized.querySelector('th')!.getAttribute('data-alignment'),
      'AlignRight',
    );
  });

  it('validates Pandoc colspec widths and fills absent column specs', () => {
    expect(() =>
      parsePandocColSpecs(
        JSON.stringify([{ alignment: 'AlignLeft', colwidth: 1.1 }]),
      ),
    ).toThrow(RangeError);
    ist(
      normalizePandocColSpecs(
        [{ alignment: 'AlignCenter', colwidth: 0.5 }],
        2,
      )[1].alignment,
      'AlignDefault',
    );
    ist(
      normalizePandocColSpecs(
        [{ alignment: 'AlignCenter', colwidth: 0.5 }],
        2,
      )[1].colwidth,
      0,
    );
  });
});

describe('Pandoc column sizing and alignment', () => {
  it('resizes both columns adjacent to an internal border within their minima', () => {
    const expanded = resizePandocWidthsAtBoundary([100, 100, 100], 0, 50, 25);
    ist(JSON.stringify(expanded.widths), JSON.stringify([150, 50, 100]));
    ist(expanded.tableWidth, 300);

    const clamped = resizePandocWidthsAtBoundary([100, 100, 100], 0, 100, 25);
    ist(JSON.stringify(clamped.widths), JSON.stringify([175, 25, 100]));
  });

  it('resizes the table edge without changing ratios until a column hits its minimum', () => {
    const expanded = resizePandocWidthsAtTableEdge([100, 200, 100], 100, 25);
    ist(JSON.stringify(expanded.widths), JSON.stringify([125, 250, 125]));
    ist(
      JSON.stringify(expanded.constrainedColumns),
      JSON.stringify([false, false, false]),
    );

    const clamped = resizePandocWidthsAtTableEdge([300, 100, 100], -200, 80);
    ist(JSON.stringify(clamped.widths), JSON.stringify([140, 80, 80]));
    ist(
      JSON.stringify(clamped.constrainedColumns),
      JSON.stringify([false, true, true]),
    );
    ist(clamped.tableWidth, 300);
  });

  it('limits table-edge resizing to the available container width', () => {
    const clamped = resizePandocWidthsAtTableEdge(
      [100, 200, 100],
      200,
      25,
      450,
    );
    ist(clamped.tableWidth, 450);
    expect(
      clamped.widths.reduce((sum, width) => sum + width, 0),
    ).toBeLessThanOrEqual(450);

    const narrow = resizePandocWidthsAtTableEdge([100, 100, 100], 0, 150, 300);
    ist(narrow.tableWidth, 300);
    ist(JSON.stringify(narrow.widths), JSON.stringify([100, 100, 100]));
  });

  it('uses cell alignment, then the starting column, then the plugin default', () => {
    ist(
      resolvePandocCellAlignment('AlignRight', 'AlignLeft', 'AlignCenter'),
      'AlignRight',
    );
    ist(
      resolvePandocCellAlignment('AlignDefault', 'AlignLeft', 'AlignCenter'),
      'AlignLeft',
    );
    ist(
      resolvePandocCellAlignment(undefined, 'AlignDefault', 'AlignCenter'),
      'AlignCenter',
    );
  });

  it('allocates the remaining relative width to automatic columns without DOM attrs', () => {
    const node = makeTable([
      { alignment: 'AlignLeft', colwidth: 0.25 },
      { alignment: 'AlignDefault', colwidth: 0 },
      { alignment: 'AlignRight', colwidth: 0.25 },
    ]);
    const table = document.createElement('table');

    updatePandocColumns(node, table, 50, 400);

    const widths = Array.from(table.querySelectorAll('col')).map((col) =>
      parseFloat(col.style.width),
    );
    ist(widths[0], 100);
    ist(widths[1], 200);
    ist(widths[2], 100);
    ist(table.style.width, '400px');
    ist(table.hasAttribute('data-width'), false);
  });

  it('fits oversized colspecs within the container width', () => {
    const node = makeTable([
      { alignment: 'AlignLeft', colwidth: 0.75 },
      { alignment: 'AlignCenter', colwidth: 0.75 },
      { alignment: 'AlignRight', colwidth: 0.75 },
    ]);
    const table = document.createElement('table');

    updatePandocColumns(node, table, 50, 400, undefined, 400);

    const widths = Array.from(table.querySelectorAll('col')).map((col) =>
      parseFloat(col.style.width),
    );
    expect(widths.reduce((sum, width) => sum + width, 0)).toBeLessThanOrEqual(
      400,
    );
    ist(table.style.width, '400px');
  });

  it('uses body metadata to mark leading rows and cells as headers', () => {
    const paragraph = schema.nodes.paragraph.create(null, schema.text('cell'));
    const row = () =>
      schema.nodes.table_row.create(null, [
        schema.nodes.table_cell.create(null, paragraph),
        schema.nodes.table_cell.create(null, paragraph),
      ]);
    const body = schema.nodes.table_body.create(null, [row(), row()]);
    const table = schema.nodes.table.create(
      {
        colspecs: [
          { alignment: 'AlignDefault', colwidth: 0 },
          { alignment: 'AlignDefault', colwidth: 0 },
        ],
      },
      body,
    );
    const state = EditorState.create({
      doc: schema.nodes.doc.create(null, table),
      plugins: [pandocColumnResizing()],
    });
    let bodyPos = -1;
    state.doc.descendants((node, pos) => {
      if (node.type.spec.tableRole === 'body') bodyPos = pos;
    });

    const result = state.applyTransaction(
      state.tr.setNodeMarkup(bodyPos, null, {
        ...body.attrs,
        headerRows: 1,
        rowHeadColumns: 1,
      }),
    );
    const resultBody = result.state.doc.firstChild!.firstChild!;

    ist(resultBody.child(0).child(0).type.spec.tableRole, 'header_cell');
    ist(resultBody.child(0).child(1).type.spec.tableRole, 'header_cell');
    ist(resultBody.child(1).child(0).type.spec.tableRole, 'header_cell');
    ist(resultBody.child(1).child(1).type.spec.tableRole, 'cell');
  });

  it('uses the first spanned column to resolve inherited alignment', () => {
    const paragraph = schema.nodes.paragraph.create(null, schema.text('cell'));
    const row = schema.nodes.table_row.create(null, [
      schema.nodes.table_cell.create(
        { colspan: 2, alignment: 'AlignDefault' },
        paragraph,
      ),
      schema.nodes.table_cell.create({ alignment: 'AlignLeft' }, paragraph),
      schema.nodes.table_cell.create({ alignment: 'AlignDefault' }, paragraph),
    ]);
    const body = schema.nodes.table_body.create(null, row);
    const colspecs = [
      { alignment: 'AlignRight', colwidth: 0.25 },
      { alignment: 'AlignLeft', colwidth: 0.25 },
      { alignment: 'AlignCenter', colwidth: 0.25 },
      { alignment: 'AlignDefault', colwidth: 0.25 },
    ];
    const table = schema.nodes.table.create({ colspecs }, body);
    const map = TableMap.get(table);
    const firstCell = table.nodeAt(map.map[0])!;
    const firstColumn = map.findCell(map.map[0]).left;
    ist(
      resolvePandocCellAlignment(
        firstCell.attrs.alignment,
        colspecs[firstColumn].alignment,
        'AlignLeft',
      ),
      'AlignRight',
    );
  });
});

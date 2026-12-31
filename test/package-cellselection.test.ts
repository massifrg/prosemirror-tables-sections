/// <reference types="node" />
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import * as rootEsm from '../dist/index.js';
import * as pandocEsm from '../dist/pandoc.js';
import * as modelEsm from 'prosemirror-model';
import * as stateEsm from 'prosemirror-state';
import * as basicSchemaEsm from 'prosemirror-schema-basic';

const requireCjs = createRequire(import.meta.url);

function checkSharedCellSelection(
  root: typeof rootEsm,
  pandoc: typeof pandocEsm,
  model: typeof modelEsm,
  state: typeof stateEsm,
  basicSchema: typeof basicSchemaEsm,
) {
  const schema = new model.Schema({
    nodes: basicSchema.schema.spec.nodes.append(
      pandoc.pandocTableNodes({ tableGroup: 'block', cellContent: 'block+' }),
    ),
    marks: basicSchema.schema.spec.marks,
  });
  const cell = () =>
    schema.nodes.table_cell.create(
      null,
      schema.nodes.paragraph.create(null, schema.text('cell')),
    );
  const row = schema.nodes.table_row.create(null, [cell(), cell(), cell()]);
  const table = schema.nodes.table.create(
    {
      colspecs: Array.from({ length: 3 }, () => ({
        alignment: 'AlignDefault',
        colwidth: 0,
      })),
    },
    schema.nodes.table_body.create(null, row),
  );
  const doc = schema.nodes.doc.create(null, table);
  const [first, second] = root.TableMap.get(table).map.map((pos) => pos + 1);
  const selection = root.CellSelection.create(doc, first, second);
  const editorState = state.EditorState.create({ doc, selection });

  expect(state.Selection.fromJSON(doc, selection.toJSON())).toBeInstanceOf(
    root.CellSelection,
  );

  let updated: typeof doc | undefined;
  const handled = pandoc.setCellAlignment('AlignCenter')(
    editorState,
    (tr) => (updated = tr.doc),
  );
  expect(handled).toBe(true);
  const cells = updated!.firstChild!.firstChild!.firstChild!;
  expect(cells.child(0).attrs.alignment).toBe('AlignCenter');
  expect(cells.child(1).attrs.alignment).toBe('AlignCenter');
  expect(cells.child(2).attrs.alignment).not.toBe('AlignCenter');
}

describe('built entry points share one CellSelection', () => {
  it('works with the ESM build', () => {
    checkSharedCellSelection(
      rootEsm,
      pandocEsm,
      modelEsm,
      stateEsm,
      basicSchemaEsm,
    );
  });

  it('works with the CommonJS build', () => {
    checkSharedCellSelection(
      requireCjs('../dist/index.cjs'),
      requireCjs('../dist/pandoc.cjs'),
      requireCjs('prosemirror-model'),
      requireCjs('prosemirror-state'),
      requireCjs('prosemirror-schema-basic'),
    );
  });
});

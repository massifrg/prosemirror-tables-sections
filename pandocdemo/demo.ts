import 'prosemirror-view/style/prosemirror.css';
import 'prosemirror-menu/style/menu.css';
import 'prosemirror-example-setup/style/style.css';
import 'prosemirror-gapcursor/style/gapcursor.css';
import '../style/tables.css';

import { DOMParser, Schema } from 'prosemirror-model';
import { schema as baseSchema } from 'prosemirror-schema-basic';
import { keymap } from 'prosemirror-keymap';
import { Command, EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { buildMenuItems, exampleSetup } from 'prosemirror-example-setup';
import { Dropdown, MenuItem } from 'prosemirror-menu';
import {
  addBodyAfter,
  addBodyBefore,
  addCaption,
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  addTableFoot,
  addTableHead,
  deleteCaption,
  deleteColumn,
  deleteRow,
  deleteSection,
  deleteTable,
  fixTables,
  goToNextCell,
  makeBody,
  makeFoot,
  makeHead,
  mergeCells,
  splitCell,
  tableEditing,
} from '../src';
import {
  pandocColumnResizing,
  pandocTableNodes,
  setPandocCellAlignment,
  setPandocColumnAlignment,
  setPandocRelativeColumnWidths,
  increasePandocBodyHeaderRows,
  decreasePandocBodyHeaderRows,
  increasePandocBodyRowHeadColumns,
  decreasePandocBodyRowHeadColumns,
} from '../src/pandoc';

const schema = new Schema({
  nodes: baseSchema.spec.nodes.append(
    pandocTableNodes({
      tableGroup: 'block',
      cellContent: 'block+',
    }),
  ),
  marks: baseSchema.spec.marks,
});

function item(label: string, command: Command): MenuItem {
  return new MenuItem({
    label,
    select: (state) => command(state),
    run: (state, dispatch, view) => {
      command(state, dispatch, view);
    },
  });
}

const tableMenu = [
  item(
    'Set column widths to 20%, 60%, 20%',
    setPandocRelativeColumnWidths([0.2, 0.6, 0.2]),
  ),
  item('Add table caption', addCaption),
  item('Delete table caption', deleteCaption),
  item('Add table head', addTableHead),
  item('Add table foot', addTableFoot),
  item('Insert body before', addBodyBefore),
  item('Insert body after', addBodyAfter),
  item('Make new body with selected rows', makeBody),
  item('Increase body header rows', increasePandocBodyHeaderRows),
  item('Decrease body header rows', decreasePandocBodyHeaderRows),
  item('Increase body header columns', increasePandocBodyRowHeadColumns),
  item('Decrease body header columns', decreasePandocBodyRowHeadColumns),
  item('Make head with selected rows', makeHead),
  item('Make foot with selected rows', makeFoot),
  item('Insert column before', addColumnBefore),
  item('Insert column after', addColumnAfter),
  item('Delete column', deleteColumn),
  item('Insert row before', addRowBefore),
  item('Insert row after', addRowAfter),
  item('Delete row', deleteRow),
  item('Delete section', deleteSection),
  item('Delete table', deleteTable),
  item('Merge cells', mergeCells),
  item('Split cell', splitCell),
  item(
    'Current column aligned to the left',
    setPandocColumnAlignment('AlignLeft'),
  ),
  item(
    'Current column aligned to the right',
    setPandocColumnAlignment('AlignRight'),
  ),
  item(
    'Current column aligned to the center',
    setPandocColumnAlignment('AlignCenter'),
  ),
  item(
    'Current column aligned to the default',
    setPandocColumnAlignment('AlignDefault'),
  ),
];

function cellAlignmentItem(
  title: string,
  path: string,
  command: Command,
): MenuItem {
  return new MenuItem({
    icon: { path, width: 24, height: 24 },
    title,
    enable: (state) => command(state),
    run: (state, dispatch, view) => {
      command(state, dispatch, view);
    },
  });
}

const cellAlignmentMenu = [
  cellAlignmentItem(
    'Selected cells aligned to the left',
    'M3 4h14v2H3zm0 5h18v2H3zm0 5h10v2H3zm0 5h14v2H3z',
    setPandocCellAlignment('AlignLeft'),
  ),
  cellAlignmentItem(
    'Selected cells aligned to the center',
    'M5 4h14v2H5zM3 9h18v2H3zm4 5h10v2H7zm-3 5h16v2H4z',
    setPandocCellAlignment('AlignCenter'),
  ),
  cellAlignmentItem(
    'Selected cells aligned to the right',
    'M7 4h14v2H7zm-4 5h18v2H3zm8 5h10v2H11zm-8 5h14v2H7z',
    setPandocCellAlignment('AlignRight'),
  ),
  cellAlignmentItem(
    'Selected cells aligned to the default',
    'M12 6V3L8 7l4 4V8c2.76 0 5 2.24 5 5a5 5 0 1 1-8.66-3.54L6.93 8.59A7 7 0 1 0 12 6z',
    setPandocCellAlignment('AlignDefault'),
  ),
];

const menu = buildMenuItems(schema).fullMenu;
menu.splice(2, 0, [new Dropdown(tableMenu, { label: 'Table' })]);
menu.splice(3, 0, cellAlignmentMenu);

const content = document.querySelector('#content');
const editor = document.querySelector('#editor');
if (!content || !editor) {
  throw new Error('Failed to find the Pandoc demo content or editor');
}

const doc = DOMParser.fromSchema(schema).parse(content);
let state = EditorState.create({
  doc,
  plugins: [
    pandocColumnResizing(),
    tableEditing(),
    keymap({
      Tab: goToNextCell(1),
      'Shift-Tab': goToNextCell(-1),
    }),
  ].concat(
    exampleSetup({
      schema,
      menuContent: menu,
    }),
  ),
});
const fix = fixTables(state);
if (fix) state = state.apply(fix.setMeta('addToHistory', false));

new EditorView(editor, { state });

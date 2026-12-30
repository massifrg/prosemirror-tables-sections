import ist from 'ist';
import { DOMParser, Schema } from 'prosemirror-model';
import { schema as baseSchema } from 'prosemirror-schema-basic';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, it } from 'vitest';
import { pandocColumnResizing } from '../src/pandoc/pandoccolumnresizing';
import {
  pandocTableNodes,
  type PandocColSpec,
} from '../src/pandoc/pandocschema';

class ResizeObserverStub implements ResizeObserver {
  constructor(_callback: ResizeObserverCallback) {}

  observe(): void {}

  unobserve(): void {}

  disconnect(): void {}
}

const schema = new Schema({
  nodes: baseSchema.spec.nodes.append(
    pandocTableNodes({
      tableGroup: 'block',
      cellContent: 'block+',
    }),
  ),
  marks: baseSchema.spec.marks,
});

describe('PandocTableView', () => {
  it('renders and aligns a parsed table after preceding document content', () => {
    const source = document.createElement('div');
    source.innerHTML = `
      <p>Resize the columns in this table.</p>
      <table data-colspecs='[{"alignment":"AlignDefault","colwidth":1}]'>
        <thead><tr><th><p>Header</p></th></tr></thead>
        <tbody data-header-rows="1" data-row-head-columns="0">
          <tr><th data-alignment="AlignDefault"><p>visible cell</p></th></tr>
        </tbody>
      </table>
    `;
    const doc = DOMParser.fromSchema(schema).parse(source);
    const root = document.createElement('div');
    document.body.appendChild(root);

    const originalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = ResizeObserverStub;
    try {
      const view = new EditorView(root, {
        state: EditorState.create({
          doc,
          plugins: [pandocColumnResizing()],
        }),
      });

      const tablePos = view.state.doc.child(0).nodeSize;
      const tableNode = view.state.doc.child(1);
      const updatedColspecs = tableNode.attrs.colspecs.map(
        (colspec: PandocColSpec) => ({
          ...colspec,
          colwidth: 0.9,
        }),
      );
      view.dispatch(
        view.state.tr.setNodeAttribute(tablePos, 'colspecs', updatedColspecs),
      );
      ist(
        view.dom.querySelector('table tbody th')?.textContent,
        'visible cell',
      );
      ist(
        (view.dom.querySelector('table tbody th') as HTMLElement).style
          .textAlign,
        'left',
      );
      view.destroy();
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
      root.remove();
    }
  });
});

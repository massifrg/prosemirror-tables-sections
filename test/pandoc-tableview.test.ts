import ist from 'ist';
import { DOMParser, Schema } from 'prosemirror-model';
import { schema as baseSchema } from 'prosemirror-schema-basic';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, it } from 'vitest';
import {
  fitPandocTableWidth,
  pandocColumnResizing,
  pandocTableNodes,
  type PandocColSpec,
} from '../src/pandoc';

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

  it('fits the selected table to its container without changing editor state', () => {
    const source = document.createElement('div');
    source.innerHTML = `
      <table data-colspecs='[
        {"alignment":"AlignDefault","colwidth":0.5},
        {"alignment":"AlignDefault","colwidth":0.5}
      ]'>
        <tbody>
          <tr><td><p>first</p></td><td><p>second</p></td></tr>
        </tbody>
      </table>
    `;
    const doc = DOMParser.fromSchema(schema).parse(source);
    let textPosition = -1;
    doc.descendants((node, pos) => {
      if (node.isText && node.text === 'first') textPosition = pos;
    });
    const root = document.createElement('div');
    document.body.appendChild(root);

    const originalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = ResizeObserverStub;
    try {
      const state = EditorState.create({
        doc,
        selection: TextSelection.create(doc, textPosition + 1),
        plugins: [pandocColumnResizing()],
      });
      const view = new EditorView(root, { state });
      const wrapper = view.dom.querySelector('.tableWrapper') as HTMLDivElement;
      Object.defineProperty(wrapper, 'clientWidth', {
        configurable: true,
        value: 400,
      });
      const table = wrapper.querySelector('table')!;
      let dispatched = false;

      ist(fitPandocTableWidth(view.state), true);
      ist(
        fitPandocTableWidth(
          view.state,
          () => {
            dispatched = true;
          },
          view,
        ),
        true,
      );
      ist(dispatched, false);
      ist(view.state, state);
      ist(table.style.width, '400px');
      ist(
        Array.from(table.querySelectorAll('col')).reduce(
          (width, col) => width + parseFloat(col.style.width),
          0,
        ),
        400,
      );
      view.destroy();
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
      root.remove();
    }
  });
});

import type { EditorType } from '@shared/schemas';

/** Blank starter file per Live editor type. */
export const DEFAULT_TEMPLATES: Record<EditorType, { filename: string; content: string; label: string }> = {
  markdown: {
    filename: 'collab-note.md',
    content: '# 协作文档\n\n在这里开始实时编辑...\n',
    label: 'Markdown 文档',
  },
  excalidraw: {
    filename: 'board.excalidraw',
    content: JSON.stringify({
      type: 'excalidraw',
      version: 2,
      source: 'cf-drop',
      elements: [],
      appState: {},
      files: {},
    }),
    label: 'Excalidraw 白板',
  },
  drawio: {
    filename: 'diagram.drawio',
    content:
      '<mxfile host="app.diagrams.net"><diagram id="page-1" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>',
    label: 'draw.io 流程图',
  },
};

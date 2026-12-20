import type { EditorType } from '@shared/schemas';
import { t } from '@/i18n/messages/live-editors';

/** Blank starter file per Live editor type. */
export const DEFAULT_TEMPLATES: Record<EditorType, { filename: string; content: string; label: string }> = {
  markdown: {
    filename: 'collab-note.md',
    content: t('templateMarkdownContent'),
    label: t('templateMarkdownLabel'),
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
    label: t('templateExcalidrawLabel'),
  },
  drawio: {
    filename: 'diagram.drawio',
    content:
      '<mxfile host="app.diagrams.net"><diagram id="page-1" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>',
    label: t('templateDrawioLabel'),
  },
};

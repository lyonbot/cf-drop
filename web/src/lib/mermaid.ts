// pele/lazy loads each diagram type as its own chunk on first use.
import { PeleError, renderAsync } from 'pele/lazy';
import { t } from '@/i18n/messages/drop';

const LIGHT = `--pele-bg:#fff;--pele-fg:#18181b;--pele-muted:#71717a;--pele-line:#52525b;--pele-surface:#f4f4f5;--pele-surface-alt:#e4e4e7;--pele-border:#d4d4d8;--pele-accent:#2563eb;--pele-critical:#dc2626;`;
const DARK = `--pele-bg:#202024;--pele-fg:#f4f4f5;--pele-muted:#a1a1aa;--pele-line:#d4d4d8;--pele-surface:#27272a;--pele-surface-alt:#3f3f46;--pele-border:#52525b;--pele-accent:#60a5fa;--pele-critical:#f87171;`;

// `.dark` follows the SPA theme toggle; `html[data-pele-auto]` (set by the standalone share
// page script) follows the OS preference since that page has no theme toggle.
const STYLE = `
.pele{${LIGHT}}
.dark .pele{${DARK}}
@media (prefers-color-scheme: dark){html[data-pele-auto] .pele{${DARK}}}
.mermaid-diagram{margin:.75rem 0;overflow-x:auto;text-align:center}
.mermaid-diagram svg{max-width:100%;height:auto}
.mermaid-error{white-space:pre-wrap;text-align:left;font-size:.75rem;color:var(--pele-critical,#dc2626)}
`;

function ensureStyle(): void {
  if (document.getElementById('pele-theme')) return;
  const style = document.createElement('style');
  style.id = 'pele-theme';
  style.textContent = STYLE;
  document.head.appendChild(style);
}

/** Replaces every ```mermaid code block under `root` with a Pele-rendered SVG. */
export async function renderMermaidBlocks(root: HTMLElement): Promise<void> {
  const blocks = Array.from(root.querySelectorAll<HTMLElement>('pre > code.language-mermaid'));
  if (blocks.length === 0) return;
  ensureStyle();

  await Promise.all(
    blocks.map(async (code) => {
      const pre = code.parentElement;
      if (!pre?.parentNode) return;
      const holder = document.createElement('div');
      holder.className = 'mermaid-diagram';
      try {
        // Markdown may come from anonymous uploads: no remote images in diagrams.
        const { svg } = await renderAsync(code.textContent ?? '', {
          maxWidth: Math.max(root.clientWidth, 320),
          images: false,
        });
        holder.innerHTML = svg;
      } catch (error) {
        if (!(error instanceof PeleError)) throw error;
        holder.className = 'mermaid-error';
        holder.textContent = t('mermaidFailed', { message: error.message });
      }
      // The block may have been replaced by a re-render while the chunk was loading.
      if (pre.parentNode) pre.parentNode.replaceChild(holder, pre);
    })
  );
}

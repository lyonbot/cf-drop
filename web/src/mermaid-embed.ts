import { renderMermaidBlocks } from '@/lib/mermaid';

// Loaded by the server-rendered Markdown share page (src/lib/markdown-page.ts) as /mermaid-embed.js.
document.documentElement.setAttribute('data-pele-auto', '');
const root = document.getElementById('md-root');
if (root) renderMermaidBlocks(root);

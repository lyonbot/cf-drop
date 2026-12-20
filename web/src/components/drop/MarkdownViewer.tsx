import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import go from 'highlight.js/lib/languages/go';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import plaintext from 'highlight.js/lib/languages/plaintext';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import 'highlight.js/styles/github-dark.css';
import { Marked } from 'marked';
import { markedHighlight } from 'marked-highlight';
import { useEffect, useMemo, useRef } from 'react';
import { t } from '@/i18n/messages/drop';
import { renderMermaidBlocks } from '@/lib/mermaid';
import { cn } from '@/lib/utils';

hljs.registerLanguage('bash', bash);
hljs.registerLanguage('sh', bash);
hljs.registerLanguage('css', css);
hljs.registerLanguage('diff', diff);
hljs.registerLanguage('go', go);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('js', javascript);
hljs.registerLanguage('json', json);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('md', markdown);
hljs.registerLanguage('plaintext', plaintext);
hljs.registerLanguage('text', plaintext);
hljs.registerLanguage('python', python);
hljs.registerLanguage('py', python);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('ts', typescript);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('html', xml);
hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('yml', yaml);

let hookRegistered = false;
if (!hookRegistered && typeof window !== 'undefined') {
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
  hookRegistered = true;
}

const marked = new Marked(
  markedHighlight({
    emptyLangClass: 'hljs',
    langPrefix: 'hljs language-',
    highlight(code, lang) {
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(code, { language: lang }).value;
      }
      return hljs.highlight(code, { language: 'plaintext' }).value;
    },
  })
);

marked.setOptions({
  gfm: true,
  breaks: true,
});

export function MarkdownViewer({
  content,
  className,
  resolveAssetUrl,
}: {
  content: string;
  className?: string;
  resolveAssetUrl?: (url: string) => string | undefined;
}) {
  const sanitizedHtml = useMemo(() => {
    if (!content.trim()) return '';
    const rawHtml = marked.parse(content) as string;
    if (!resolveAssetUrl || typeof document === 'undefined') {
      return DOMPurify.sanitize(rawHtml);
    }
    const fragment = DOMPurify.sanitize(rawHtml, { RETURN_DOM_FRAGMENT: true });
    if (!fragment) return '';
    for (const el of fragment.querySelectorAll('img[src], a[href]')) {
      const attr = el.tagName === 'IMG' ? 'src' : 'href';
      const rawVal = el.getAttribute(attr);
      if (!rawVal) continue;
      const resolved = resolveAssetUrl(rawVal);
      if (resolved) {
        el.setAttribute(attr, resolved);
      }
    }
    const wrapper = document.createElement('div');
    wrapper.appendChild(fragment);
    return wrapper.innerHTML;
  }, [content, resolveAssetUrl]);

  const containerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (containerRef.current) void renderMermaidBlocks(containerRef.current);
  }, [sanitizedHtml]);

  if (!content.trim()) {
    return <p className={cn('text-sm text-muted-foreground', className)}>{t('noContent')}</p>;
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        'max-w-none text-sm leading-relaxed break-words',
        '[&_h1]:text-xl [&_h1]:font-bold [&_h1]:mb-3 [&_h1]:border-b [&_h1]:pb-2',
        '[&_h2]:text-lg [&_h2]:font-semibold [&_h2]:mt-5 [&_h2]:mb-2',
        '[&_h3]:text-base [&_h3]:font-semibold [&_h3]:mt-4 [&_h3]:mb-1.5',
        '[&_h4]:text-sm [&_h4]:font-semibold [&_h4]:mt-3 [&_h4]:mb-1',
        '[&_p]:my-2.5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0',
        '[&_ul]:my-2.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2.5 [&_ol]:list-decimal [&_ol]:pl-5',
        '[&_li]:my-1 [&_li>ul]:my-1 [&_li>ol]:my-1',
        '[&_hr]:my-4 [&_hr]:border-border',
        '[&_img]:my-2 [&_img]:max-w-full [&_img]:rounded-lg [&_img]:border',
        '[&_pre]:my-3 [&_pre]:rounded-lg [&_pre]:p-3 [&_pre]:overflow-x-auto [&_pre]:bg-zinc-900 [&_pre]:text-zinc-100',
        '[&_code]:font-mono [&_code]:text-xs',
        '[&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-1.5 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:rounded',
        '[&_pre_code]:bg-transparent [&_pre_code]:p-0',
        '[&_table]:my-3 [&_table]:block [&_table]:w-full [&_table]:overflow-x-auto [&_table]:border-collapse',
        '[&_th]:border [&_th]:bg-muted [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-medium',
        '[&_td]:border [&_td]:px-3 [&_td]:py-1.5',
        '[&_blockquote]:my-3 [&_blockquote]:border-l-3 [&_blockquote]:border-primary/60 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground',
        '[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2',
        className
      )}
      dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
    />
  );
}

export default MarkdownViewer;

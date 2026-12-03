import { isBrowserUserAgent } from './mime';

export interface PipeGetMode {
  kind: 'console' | 'stream';
  replay: boolean;
  keepOpen: boolean;
}

export function classifyPipeGetMode(url: URL, headers: Headers): PipeGetMode {
  const raw = url.searchParams.get('raw') === '1';
  const replayParam = url.searchParams.get('replay') === '1';
  const onceParam = url.searchParams.get('once') === '1';
  const dumpParam = url.searchParams.get('dump') === '1';

  const accept = (headers.get('accept') ?? '').toLowerCase();
  const wantsStreamHeader =
    accept.includes('application/octet-stream') || accept.includes('text/event-stream');
  const isBrowser = isBrowserUserAgent(headers.get('user-agent'));

  const hasFlowParam = raw || replayParam || onceParam || dumpParam;

  if (isBrowser && !hasFlowParam && !wantsStreamHeader) {
    return { kind: 'console', replay: false, keepOpen: false };
  }

  if (onceParam || dumpParam) {
    return { kind: 'stream', replay: true, keepOpen: false };
  }

  if (replayParam) {
    return { kind: 'stream', replay: true, keepOpen: true };
  }

  return { kind: 'stream', replay: false, keepOpen: true };
}

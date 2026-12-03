import { ArrowDown, MessageSquare, Send, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { ChatMessage, WsStatus } from '@/components/live/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { useMediaQuery } from '@/hooks/use-media-query';
import { cn } from '@/lib/utils';
import dayjs from 'dayjs';

interface LiveChatPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  messages: ChatMessage[];
  selfSessionId: string | null;
  wsStatus: WsStatus;
  roomEnded: boolean;
  onSendMessage: (text: string) => void;
}

export function LiveChatPanel({
  open,
  onOpenChange,
  messages,
  selfSessionId,
  wsStatus,
  roomEnded,
  onSendMessage,
}: LiveChatPanelProps) {
  const isWideDesktop = useMediaQuery('(min-width: 1024px)');
  const [draft, setDraft] = useState('');
  const [showJumpPill, setShowJumpPill] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (nearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      setShowJumpPill(false);
    } else if (messages.length > 0) {
      setShowJumpPill(true);
    }
  }, [messages.length]);

  function handleScroll() {
    const el = listRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const isNear = distance <= 80;
    nearBottomRef.current = isNear;
    if (isNear) setShowJumpPill(false);
  }

  function jumpToBottom() {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    nearBottomRef.current = true;
    setShowJumpPill(false);
  }

  function submitDraft() {
    const trimmed = draft.trim();
    if (!trimmed || wsStatus !== 'connected' || roomEnded) return;
    onSendMessage(trimmed);
    setDraft('');
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submitDraft();
    }
  }

  const innerContent = (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <div className="flex h-11 shrink-0 items-center justify-between border-b px-3">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-primary" />
          <span className="text-sm font-semibold">房间讨论</span>
          <Badge variant="secondary" className="font-mono text-[11px]">
            {messages.length}
          </Badge>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          onClick={() => onOpenChange(false)}
          data-testid="live-chat-close"
          aria-label="关闭讨论区"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="relative min-h-0 flex-1">
        <div
          ref={listRef}
          onScroll={handleScroll}
          data-testid="live-chat-messages"
          className="h-full overflow-y-auto p-3 space-y-3"
        >
          {messages.length === 0 ? (
            <div
              data-testid="live-chat-empty"
              className="flex h-full flex-col items-center justify-center text-center text-xs text-muted-foreground"
            >
              <MessageSquare className="mb-2 h-6 w-6 opacity-40" />
              <p>暂无讨论消息，发送第一条留言吧</p>
            </div>
          ) : (
            messages.map((msg) => {
              const isSelf = Boolean(selfSessionId && msg.senderId === selfSessionId);
              return (
                <div
                  key={msg.id}
                  data-testid={`live-chat-message-${msg.id}`}
                  className={cn('flex flex-col gap-1', isSelf ? 'items-end' : 'items-start')}
                >
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span className="font-medium text-foreground">{msg.senderName}</span>
                    {msg.isAdmin ? (
                      <Badge variant="default" className="h-4 px-1 text-[10px]">
                        管理员
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="h-4 px-1 text-[10px]">
                        访客
                      </Badge>
                    )}
                    <span className="font-mono text-muted-foreground">
                      {dayjs(msg.createdAt).format('HH:mm')}
                    </span>
                  </div>
                  <div
                    className={cn(
                      'max-w-[90%] rounded-xl px-3 py-2 text-sm whitespace-pre-wrap break-words',
                      isSelf
                        ? 'border border-primary/20 bg-primary/10 text-foreground'
                        : 'bg-muted/70 text-foreground'
                    )}
                  >
                    {msg.text}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {showJumpPill ? (
          <button
            type="button"
            onClick={jumpToBottom}
            data-testid="live-chat-jump-bottom"
            className="absolute bottom-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground shadow-md"
          >
            <ArrowDown className="h-3 w-3" />
            有新消息
          </button>
        ) : null}
      </div>

      <div className="shrink-0 border-t bg-background p-3" data-testid="live-chat-composer">
        {roomEnded ? (
          <p className="py-1.5 text-center text-xs text-muted-foreground">
            房间已结束，讨论区已归档为只读
          </p>
        ) : (
          <div className="flex items-end gap-2">
            <Textarea
              rows={2}
              value={draft}
              disabled={wsStatus !== 'connected'}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="输入消息... (Enter 发送，Shift+Enter 换行)"
              className="min-h-[42px] max-h-28 resize-none text-sm"
              data-testid="live-chat-input"
            />
            <Button
              type="button"
              size="icon"
              disabled={wsStatus !== 'connected' || !draft.trim()}
              onClick={submitDraft}
              data-testid="live-chat-send"
              aria-label="发送消息"
            >
              <Send className="h-4 w-4" />
            </Button>
          </div>
        )}
      </div>
    </div>
  );

  if (isWideDesktop) {
    if (!open) return null;
    return (
      <aside
        data-testid="live-chat-sidebar"
        className="w-80 shrink-0 border-l bg-card flex flex-col min-h-0 overflow-hidden"
      >
        {innerContent}
      </aside>
    );
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        data-testid="live-chat-sheet"
        className="w-[88vw] max-w-sm p-0 flex flex-col h-dvh [&>button]:hidden"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>房间讨论</SheetTitle>
        </SheetHeader>
        {innerContent}
      </SheetContent>
    </Sheet>
  );
}

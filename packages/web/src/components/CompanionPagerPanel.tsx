import { useEffect, useRef, useState } from 'react';
import { Loader2, MessageSquare, Radio, Send, Shield, X } from 'lucide-react';
import type { PublicCompanionView } from '@coc-kp/shared';
import { getTrustBandDisplay } from '../utils/coc7';
import { MarkdownText } from './MarkdownText';

interface CompanionPagerPanelProps {
  companions: PublicCompanionView[];
  disabled?: boolean;
  sendingCompanionId: string | null;
  onSendMessage: (companionId: string, message: string) => Promise<void>;
  onMarkRead: (companionId: string) => void;
}

export function CompanionPagerPanel({
  companions,
  disabled,
  sendingCompanionId,
  onSendMessage,
  onMarkRead,
}: CompanionPagerPanelProps) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const activeCompanion = companions.find((c) => c.id === activeId) ?? null;

  useEffect(() => {
    if (activeCompanion && activeCompanion.unreadMessageCount > 0) {
      onMarkRead(activeCompanion.id);
    }
  }, [activeCompanion, onMarkRead]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [activeCompanion?.messages.length, activeId]);

  const handleSend = async () => {
    if (!activeCompanion || !draft.trim() || disabled || sendingCompanionId) return;
    const text = draft.trim();
    setDraft('');
    await onSendMessage(activeCompanion.id, text);
  };

  if (companions.length === 0) {
    return (
      <div className="pager-screen rounded-md p-4 text-center font-mono-dossier text-xs text-[#38e08e]/70">
        <Radio className="mx-auto mb-2 h-5 w-5 opacity-70" />
        <div>NO SIGNAL / 暂无已联络队友</div>
        <p className="mt-1 font-sans text-[11px] text-[#6d9c84]">
          随着调查推进，可联络的协查伙伴将在此频道上线。
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {/* Vintage Pager Header Strip */}
      <div className="pager-screen flex items-center justify-between rounded px-3 py-1.5 font-mono-dossier text-[10px] text-[#38e08e]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-[#38e08e] shadow-[0_0_8px_#38e08e]" />
          PAGER · 独立加密频道
        </span>
        <span className="opacity-75">{companions.length} ONLINE</span>
      </div>

      {/* Companion Cards */}
      <div className="space-y-2">
        {companions.map((comp) => {
          const trust = getTrustBandDisplay(comp.trustBand);
          const isOpen = activeId === comp.id;
          const latestMsg = comp.messages[comp.messages.length - 1];

          return (
            <div
              key={comp.id}
              className={`rounded-md border transition ${
                isOpen
                  ? 'border-[#38e08e]/55 bg-[#091812]'
                  : 'border-[#21313a] bg-[#0c1217] hover:border-[#324a58]'
              }`}
            >
              <button
                type="button"
                onClick={() => setActiveId(isOpen ? null : comp.id)}
                className="flex w-full items-start justify-between gap-2 p-3 text-left"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-narrative text-sm font-semibold text-[#f1eadc]">
                      {comp.name}
                    </span>
                    <span className="text-[11px] text-[#889aa5]">· {comp.roleLabel}</span>
                    <span
                      className={`rounded border px-1.5 py-0.2 text-[10px] font-medium ${trust.className}`}
                    >
                      {trust.label}
                    </span>
                  </div>

                  <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#92a2ac]">
                    {comp.publicPersona}
                  </p>

                  {latestMsg && (
                    <div className="mt-1.5 truncate rounded bg-[#07110d] px-2 py-1 font-mono-dossier text-[10px] text-[#5ce5a1]/90">
                      [{latestMsg.sentAtLabel}] {latestMsg.content}
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <span className="rounded border border-[#1d3b2f] bg-[#081711] px-1.5 py-0.5 font-mono-dossier text-[9px] text-[#4ed892]">
                    {comp.contactChannel}
                  </span>
                  {comp.unreadMessageCount > 0 && (
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#c43b47] px-1.5 font-mono-dossier text-[10px] font-bold text-white shadow-[0_0_10px_rgba(196,59,71,0.75)]">
                      {comp.unreadMessageCount}
                    </span>
                  )}
                </div>
              </button>

              {/* Expanded Direct Pager / Private Chat Drawer */}
              {isOpen && (
                <div className="border-t border-[#1b3a2d] p-3 pt-2.5">
                  <div className="mb-2 flex items-center justify-between text-[10px] text-[#6fa98c]">
                    <span className="inline-flex items-center gap-1">
                      <Shield className="h-3 w-3 text-[#38e08e]" />
                      独立视野代理 · 仅共享你们彼此交换过的信息
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveId(null)}
                      className="rounded p-0.5 text-[#6f8f7f] hover:text-[#b4f7d4]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div
                    ref={scrollRef}
                    className="pager-screen max-h-52 space-y-2 overflow-y-auto rounded p-2.5 text-xs"
                  >
                    {comp.messages.length === 0 ? (
                      <div className="py-4 text-center font-mono-dossier text-[11px] text-[#38e08e]/55">
                        暂无往来讯息 · 可主动发送联络或回应邀约
                      </div>
                    ) : (
                      comp.messages.map((msg) => (
                        <div
                          key={msg.id}
                          className="rounded border border-[#1c4232]/80 bg-[#07150f]/90 p-2"
                        >
                          <div className="mb-1 flex items-center justify-between font-mono-dossier text-[10px] text-[#4ec78b]">
                            <span>{msg.channel}</span>
                            <span>{msg.sentAtLabel}</span>
                          </div>
                          <MarkdownText
                            content={msg.content}
                            compact
                            className="leading-relaxed text-[#cbf7e0]"
                          />
                        </div>
                      ))
                    )}
                  </div>

                  <div className="mt-2 flex gap-1.5">
                    <input
                      type="text"
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void handleSend();
                        }
                      }}
                      disabled={disabled || sendingCompanionId === comp.id}
                      placeholder={`通过${comp.contactChannel}向${comp.name}留言...`}
                      className="min-w-0 flex-1 rounded border border-[#1f4234] bg-[#06110c] px-2.5 py-1.5 text-xs text-[#d6fae6] placeholder-[#4a7863] outline-none focus:border-[#38e08e]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSend()}
                      disabled={disabled || !draft.trim() || sendingCompanionId === comp.id}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-[#38e08e]/60 bg-[#0d2b1f] px-3 py-1.5 text-xs font-medium text-[#9cf4c6] transition hover:bg-[#143d2c] disabled:opacity-45"
                    >
                      {sendingCompanionId === comp.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      发讯
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Subtle footer legend */}
      <div className="flex items-center gap-1.5 px-1 text-[10px] text-[#6d7f8a]">
        <MessageSquare className="h-3 w-3 text-[#38e08e]/75" />
        <span>点击队友卡片可展开私密联络记录并回复协查邀约</span>
      </div>
    </div>
  );
}

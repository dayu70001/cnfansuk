"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import Link from "next/link";
import {
  QUICK_QUESTION_ITEMS,
  type QuickQuestionId,
  type SupportActionLink,
  type SupportIntentId,
  type SupportQuickReplyChip,
} from "@/lib/customerSupportKnowledge";
import {
  buildSafeSupportTelegramHref,
  buildSafeSupportWhatsappHref,
  containsSensitiveSupportData,
  createInitialSupportContext,
  matchCustomerSupportMessage,
  type PreferredHumanChannel,
  type SupportConversationContext,
} from "@/lib/customerSupportMatcher";
import styles from "./FloatingContact.module.css";

const STORAGE_KEY = "cnfans_support_chat_v2";
const MAX_MESSAGES = 30;
const SESSION_TTL_MS = 60 * 60 * 1000; // 60 minutes
const MAX_INPUT_CHARS = 500;

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  intentId?: SupportIntentId | "fallback";
  links?: SupportActionLink[];
  quickReplies?: SupportQuickReplyChip[];
  needsHuman?: boolean;
  showChannels?: boolean;
  sensitiveHandoff?: boolean;
  preferredChannel?: PreferredHumanChannel;
  showQuickQuestionsPrompt?: boolean;
  handoffQuestion?: string;
  containsSensitive?: boolean;
};

type PersistedSession = {
  updatedAt: number;
  context: SupportConversationContext;
  messages: ChatMessage[];
};

let memorySession: PersistedSession = {
  updatedAt: Date.now(),
  context: createInitialSupportContext(),
  messages: [],
};

let messageSeq = 0;
function nextMessageId(prefix: "u" | "a"): string {
  messageSeq += 1;
  return `${prefix}-${Date.now()}-${messageSeq}`;
}

function loadSession(): PersistedSession {
  const now = Date.now();
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      const raw = window.sessionStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedSession>;
        if (
          typeof parsed.updatedAt === "number" &&
          now - parsed.updatedAt <= SESSION_TTL_MS &&
          Array.isArray(parsed.messages)
        ) {
          const validMessages = parsed.messages
            .filter(
              (m): m is ChatMessage =>
                Boolean(m) &&
                typeof m.id === "string" &&
                (m.role === "user" || m.role === "assistant") &&
                typeof m.text === "string",
            )
            .slice(-MAX_MESSAGES);
          memorySession = {
            updatedAt: parsed.updatedAt,
            context: parsed.context ?? createInitialSupportContext(),
            messages: validMessages,
          };
          return memorySession;
        }
        window.sessionStorage.removeItem(STORAGE_KEY);
      }
    }
  } catch {
    // Safe fallback to in-memory session
  }

  if (now - memorySession.updatedAt > SESSION_TTL_MS) {
    memorySession = {
      updatedAt: now,
      context: createInitialSupportContext(),
      messages: [],
    };
  }
  return memorySession;
}

function saveSession(messages: ChatMessage[], context: SupportConversationContext): void {
  const trimmed = messages.slice(-MAX_MESSAGES);
  const now = Date.now();
  memorySession = { updatedAt: now, context, messages: trimmed };

  // Never persist messages flagged as containing sensitive PII or body stats
  const persistableMessages = trimmed.filter((m) => !m.containsSensitive);
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      if (persistableMessages.length === 0) {
        window.sessionStorage.removeItem(STORAGE_KEY);
      } else {
        const payload: PersistedSession = {
          updatedAt: now,
          context,
          messages: persistableMessages,
        };
        window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      }
    }
  } catch {
    // Safe fallback to memory-only session
  }
}

function clearPersistedSession(): void {
  memorySession = {
    updatedAt: Date.now(),
    context: createInitialSupportContext(),
    messages: [],
  };
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      window.sessionStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export type FloatingSupportPanelProps = {
  pathname: string | null;
  pdpTitle: string | null;
  personalWhatsappUrl: string;
  personalTelegramUrl: string;
  whatsappChannelUrl: string;
  telegramChannelUrl: string;
  onClose: (restoreFocus?: boolean) => void;
};

type ActiveUtilityDrawer = "none" | "quick" | "contact";

export function FloatingSupportPanel({
  pathname,
  pdpTitle,
  personalWhatsappUrl,
  personalTelegramUrl,
  whatsappChannelUrl,
  telegramChannelUrl,
  onClose,
}: FloatingSupportPanelProps) {
  const initialSession = loadSession();
  const [messages, setMessages] = useState<ChatMessage[]>(() => initialSession.messages);
  const [context, setContext] = useState<SupportConversationContext>(() => initialSession.context);
  const [inputValue, setInputValue] = useState("");
  const [utilityDrawer, setUtilityDrawer] = useState<ActiveUtilityDrawer>("none");
  const [viewportStyle, setViewportStyle] = useState<{ maxHeight?: string; marginBottom?: string } | null>(null);

  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const contextRef = useRef<SupportConversationContext>(context);
  const composingRef = useRef(false);
  const isNearBottomRef = useRef(true);
  const forceScrollRef = useRef(false);

  useEffect(() => {
    contextRef.current = context;
  }, [context]);

  const inConversation = messages.length > 0;
  const isProductPage = /^\/product\/[^/]+\/?$/.test((pathname || "").split("?")[0]);
  const safeTelegramUrl = buildSafeSupportTelegramHref(personalTelegramUrl) || personalTelegramUrl;
  const defaultWhatsappUrl = buildSafeSupportWhatsappHref(personalWhatsappUrl, pathname, pdpTitle);

  useEffect(() => {
    closeBtnRef.current?.focus({ preventScroll: true });
  }, []);

  // Track dynamic visualViewport so mobile virtual keyboard never covers the bottom composer
  useEffect(() => {
    if (typeof window === "undefined") return;
    const vv = window.visualViewport;

    const syncViewport = () => {
      const isMobile = window.innerWidth <= 860;
      if (!isMobile) {
        setViewportStyle(null);
        return;
      }
      const visibleHeight = vv ? Math.round(vv.height) : window.innerHeight;
      const offsetTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
      const keyboardInset = vv ? Math.max(0, Math.round(window.innerHeight - (offsetTop + visibleHeight))) : 0;
      const maxH = Math.max(240, visibleHeight - 24);
      setViewportStyle({
        maxHeight: `${maxH}px`,
        marginBottom: keyboardInset > 0 ? `${keyboardInset}px` : undefined,
      });
    };

    syncViewport();
    window.addEventListener("resize", syncViewport, { passive: true });
    window.addEventListener("orientationchange", syncViewport, { passive: true });
    vv?.addEventListener("resize", syncViewport);
    vv?.addEventListener("scroll", syncViewport);

    return () => {
      window.removeEventListener("resize", syncViewport);
      window.removeEventListener("orientationchange", syncViewport);
      vv?.removeEventListener("resize", syncViewport);
      vv?.removeEventListener("scroll", syncViewport);
    };
  }, []);

  // Auto-resize textarea within bounded height
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextHeight = Math.min(104, Math.max(40, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [inputValue]);

  // Smart auto-scroll: scroll to latest when user sends a message or was already near the bottom
  useEffect(() => {
    const container = scrollRef.current;
    if (!container || messages.length === 0) return;
    if (forceScrollRef.current || isNearBottomRef.current) {
      forceScrollRef.current = false;
      requestAnimationFrame(() => {
        container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
      });
    }
  }, [messages.length, utilityDrawer]);

  const handleScroll = useCallback(() => {
    const container = scrollRef.current;
    if (!container) return;
    const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 64;
  }, []);

  const submitUserMessage = useCallback(
    (rawText: string, explicitQuickId?: QuickQuestionId) => {
      const cleaned = rawText.replace(/\r\n/g, "\n").trim().slice(0, MAX_INPUT_CHARS);
      if (!cleaned) return;

      const sensitive = containsSensitiveSupportData(cleaned);
      const currentCtx = contextRef.current;

      let match = matchCustomerSupportMessage(cleaned, {
        context: explicitQuickId ? createInitialSupportContext() : currentCtx,
        isProductPage,
        productTitle: pdpTitle,
      });

      if (explicitQuickId) {
        const rule = QUICK_QUESTION_ITEMS.find((r) => r.id === explicitQuickId);
        if (rule) {
          match = {
            ...match,
            matched: true,
            intentId: rule.id,
            reply: rule.reply,
            links: [...rule.links],
            needsHuman: rule.needsHuman,
            showChannels: rule.showChannels,
            sensitiveHandoff: rule.sensitiveHandoff,
            isFallback: false,
            nextContext: {
              lastIntentId: rule.id,
              lastDomain: rule.domain,
              consecutiveUnknownCount: 0,
              turnsSinceContextUpdate: 0,
              updatedAt: Date.now(),
            },
          };
        }
      }

      const userMsg: ChatMessage = {
        id: nextMessageId("u"),
        role: "user",
        text: cleaned,
        containsSensitive: sensitive,
      };

      const botMsg: ChatMessage = {
        id: nextMessageId("a"),
        role: "assistant",
        text: match.reply,
        intentId: match.intentId,
        links: match.links,
        quickReplies: match.quickReplies,
        needsHuman: match.needsHuman,
        showChannels: match.showChannels,
        sensitiveHandoff: match.sensitiveHandoff,
        preferredChannel: match.preferredChannel,
        showQuickQuestionsPrompt: match.showQuickQuestionsPrompt,
        handoffQuestion: match.needsHuman && !sensitive && !match.sensitiveHandoff ? cleaned : undefined,
      };

      forceScrollRef.current = true;
      setUtilityDrawer("none");
      contextRef.current = match.nextContext;
      setContext(match.nextContext);
      setMessages((prev) => {
        const updated = [...prev, userMsg, botMsg].slice(-MAX_MESSAGES);
        saveSession(updated, match.nextContext);
        return updated;
      });
    },
    [isProductPage, pdpTitle],
  );

  const handleQuickQuestionClick = useCallback(
    (id: QuickQuestionId) => {
      const rule = QUICK_QUESTION_ITEMS.find((item) => item.id === id);
      if (!rule) return;
      submitUserMessage(rule.userMessage || rule.quickTitle || rule.categoryEn, id);
    },
    [submitUserMessage],
  );

  const handleFormSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (composingRef.current) return;
      const trimmed = inputValue.trim();
      if (!trimmed) return;
      setInputValue("");
      submitUserMessage(trimmed);
    },
    [inputValue, submitUserMessage],
  );

  const handleTextareaKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === "Enter" && !event.shiftKey) {
        if (composingRef.current || event.nativeEvent.isComposing) return;
        event.preventDefault();
        const trimmed = inputValue.trim();
        if (!trimmed) return;
        setInputValue("");
        submitUserMessage(trimmed);
      }
    },
    [inputValue, submitUserMessage],
  );

  const handleClearChat = useCallback(() => {
    const fresh = createInitialSupportContext();
    clearPersistedSession();
    contextRef.current = fresh;
    setContext(fresh);
    setMessages([]);
    setUtilityDrawer("none");
    setInputValue("");
    scrollRef.current?.scrollTo({ top: 0 });
  }, []);

  const lastSafeUserQuestion = (() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m.role === "user" && !m.containsSensitive) return m.text;
    }
    return null;
  })();

  const windowInlineStyle = viewportStyle
    ? { maxHeight: viewportStyle.maxHeight, marginBottom: viewportStyle.marginBottom }
    : undefined;

  return (
    <>
      <div className={styles.mobileBackdrop} aria-hidden="true" onClick={() => onClose(false)} />
      <div
        id="floating-contact-panel"
        className={styles.window}
        style={windowInlineStyle}
        role="dialog"
        aria-labelledby="support-window-title"
        data-floating-contact-panel="true"
        data-chat-mode={inConversation ? "conversation" : "initial"}
      >
        {/* 1. Compact Fixed Header */}
        <header className={styles.windowHead}>
          <div className={styles.windowHeadCopy}>
            <h2 id="support-window-title" className={styles.windowTitle}>
              CNFANS UK
            </h2>
            <p className={styles.windowSubtitle}>Customer Support</p>
          </div>
          <div className={styles.windowHeadActions}>
            {inConversation ? (
              <button
                type="button"
                className={styles.headIconBtn}
                onClick={handleClearChat}
                aria-label="Clear chat and return to topics"
                title="Start again"
                data-clear-chat-header="true"
              >
                <ResetIcon />
              </button>
            ) : null}
            <button
              ref={closeBtnRef}
              type="button"
              className={styles.closeBtn}
              onClick={() => onClose(true)}
              aria-label="Close support chat"
            >
              ×
            </button>
          </div>
        </header>

        {/* 2. Scrollable Middle Area */}
        <div
          className={styles.windowBody}
          ref={scrollRef}
          onScroll={handleScroll}
          data-chat-scroll="true"
        >
          {!inConversation ? (
            <div className={styles.initialScreen} data-chat-initial="true">
              <div className={styles.welcomeBlock}>
                <p className={styles.welcomeLead}>Hi there! 👋</p>
                <p className={styles.welcomeTitle}>How can we help you today?</p>
                <p className={styles.welcomeSub}>
                  Choose a topic below or type your question. Automated help with direct team support below.
                </p>
              </div>

              <div className={styles.block} role="region" aria-label="Quick questions">
                <div className={styles.quickGrid} data-quick-questions="true">
                  {QUICK_QUESTION_ITEMS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={styles.quickBtn}
                      data-quick-question-id={item.id}
                      onClick={() => handleQuickQuestionClick(item.id as QuickQuestionId)}
                    >
                      <QuickTopicIcon id={item.id as QuickQuestionId} />
                      <span className={styles.quickBtnText}>{item.quickTitle}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.block} role="region" aria-label="Contact our team" data-human-support-section="true">
                <h3 className={styles.blockHeading}>Contact our team</h3>
                <div className={styles.directGrid}>
                  <a
                    className={styles.directBtn}
                    href={defaultWhatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-contact-channel="whatsapp_personal"
                  >
                    <WhatsAppOfficialIcon size={20} />
                    <span>WhatsApp</span>
                  </a>
                  <a
                    className={styles.directBtn}
                    href={safeTelegramUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-contact-channel="telegram_personal"
                  >
                    <TelegramOfficialIcon size={20} />
                    <span>Telegram</span>
                  </a>
                </div>
              </div>

              <div className={styles.channelsBlock} role="region" aria-label="Follow our channels" data-channels-section="true">
                <h3 className={styles.channelsHeading}>Follow our channels</h3>
                <div className={styles.channelsRow}>
                  <a
                    className={styles.channelLink}
                    href={whatsappChannelUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-contact-channel="whatsapp_channel"
                  >
                    <WhatsAppOfficialIcon size={14} />
                    <span>WhatsApp Channel ↗</span>
                  </a>
                  <a
                    className={styles.channelLink}
                    href={telegramChannelUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-contact-channel="telegram_channel"
                  >
                    <TelegramOfficialIcon size={14} />
                    <span>Telegram Channel ↗</span>
                  </a>
                </div>
              </div>
            </div>
          ) : (
            <div className={styles.chatThread} role="log" aria-live="polite" aria-label="Support conversation" data-chat-thread="true">
              {messages.map((msg, idx) => {
                if (msg.role === "user") {
                  return (
                    <div key={msg.id} className={styles.msgRowUser} data-chat-msg="user">
                      <div className={styles.bubbleUser}>{msg.text}</div>
                    </div>
                  );
                }

                const isLatestAssistant = idx === messages.length - 1;
                const waHref = buildSafeSupportWhatsappHref(
                  personalWhatsappUrl,
                  pathname,
                  pdpTitle,
                  msg.sensitiveHandoff ? null : msg.handoffQuestion || lastSafeUserQuestion,
                  Boolean(msg.sensitiveHandoff),
                );

                return (
                  <div
                    key={msg.id}
                    className={styles.msgRowBot}
                    data-chat-msg="assistant"
                    data-intent-id={msg.intentId || ""}
                  >
                    <div className={styles.bubbleBot}>{msg.text}</div>

                    {isLatestAssistant && msg.quickReplies && msg.quickReplies.length > 0 ? (
                      <div className={styles.quickReplyRow} data-msg-quick-replies="true">
                        {msg.quickReplies.map((chip) => (
                          <button
                            key={chip.label}
                            type="button"
                            className={styles.quickReplyChip}
                            onClick={() => submitUserMessage(chip.sendText)}
                          >
                            {chip.label}
                          </button>
                        ))}
                      </div>
                    ) : null}

                    {msg.links && msg.links.length > 0 ? (
                      <div className={styles.msgActions} data-msg-links="true">
                        {msg.links.map((link) => (
                          <Link
                            key={link.href}
                            href={link.href}
                            prefetch={false}
                            className={styles.msgLinkBtn}
                            onClick={() => onClose(false)}
                          >
                            <span>{link.label}</span>
                            <span aria-hidden="true">↗</span>
                          </Link>
                        ))}
                      </div>
                    ) : null}

                    {msg.showQuickQuestionsPrompt ? (
                      <div className={styles.msgActions}>
                        <button
                          type="button"
                          className={styles.msgLinkBtn}
                          onClick={() => setUtilityDrawer("quick")}
                        >
                          <span>Browse quick questions</span>
                        </button>
                      </div>
                    ) : null}

                    {msg.showChannels ? (
                      <div className={styles.msgChannelsRow} data-msg-channels="true">
                        <a
                          className={styles.msgChannelBtn}
                          href={whatsappChannelUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-contact-channel="whatsapp_channel"
                        >
                          <WhatsAppOfficialIcon size={15} />
                          <span>WhatsApp Channel ↗</span>
                        </a>
                        <a
                          className={styles.msgChannelBtn}
                          href={telegramChannelUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-contact-channel="telegram_channel"
                        >
                          <TelegramOfficialIcon size={15} />
                          <span>Telegram Channel ↗</span>
                        </a>
                      </div>
                    ) : null}

                    {msg.needsHuman ? (
                      <div className={styles.msgHumanGrid} data-msg-human-buttons="true">
                        <a
                          className={
                            msg.preferredChannel === "whatsapp"
                              ? `${styles.directBtn} ${styles.directBtnCompact} ${styles.directBtnPriority}`
                              : `${styles.directBtn} ${styles.directBtnCompact}`
                          }
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-contact-channel="whatsapp_personal"
                        >
                          <WhatsAppOfficialIcon size={18} />
                          <span>WhatsApp</span>
                        </a>
                        <a
                          className={
                            msg.preferredChannel === "telegram"
                              ? `${styles.directBtn} ${styles.directBtnCompact} ${styles.directBtnPriority}`
                              : `${styles.directBtn} ${styles.directBtnCompact}`
                          }
                          href={safeTelegramUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-contact-channel="telegram_personal"
                        >
                          <TelegramOfficialIcon size={18} />
                          <span>Telegram</span>
                        </a>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 3. Compact Conversation Action Bar + Inline Drawers */}
        {inConversation ? (
          <div className={styles.conversationDock}>
            {utilityDrawer === "quick" ? (
              <div className={styles.inlineTray} data-inline-quick-tray="true">
                <div className={styles.inlineTrayHead}>
                  <span>Quick questions</span>
                  <button
                    type="button"
                    className={styles.inlineTrayClose}
                    onClick={() => setUtilityDrawer("none")}
                    aria-label="Hide quick questions"
                  >
                    ×
                  </button>
                </div>
                <div className={styles.quickGrid}>
                  {QUICK_QUESTION_ITEMS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`${styles.quickBtn} ${styles.quickBtnTight}`}
                      data-quick-question-id={item.id}
                      onClick={() => handleQuickQuestionClick(item.id as QuickQuestionId)}
                    >
                      <QuickTopicIcon id={item.id as QuickQuestionId} />
                      <span className={styles.quickBtnText}>{item.quickTitle}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {utilityDrawer === "contact" ? (
              <div className={styles.inlineTray} data-inline-contact-tray="true">
                <div className={styles.inlineTrayHead}>
                  <span>Contact our team</span>
                  <button
                    type="button"
                    className={styles.inlineTrayClose}
                    onClick={() => setUtilityDrawer("none")}
                    aria-label="Hide contact options"
                  >
                    ×
                  </button>
                </div>
                <div className={styles.directGrid}>
                  <a
                    className={`${styles.directBtn} ${styles.directBtnCompact}`}
                    href={buildSafeSupportWhatsappHref(
                      personalWhatsappUrl,
                      pathname,
                      pdpTitle,
                      lastSafeUserQuestion,
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-contact-channel="whatsapp_personal"
                  >
                    <WhatsAppOfficialIcon size={18} />
                    <span>WhatsApp</span>
                  </a>
                  <a
                    className={`${styles.directBtn} ${styles.directBtnCompact}`}
                    href={safeTelegramUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-contact-channel="telegram_personal"
                  >
                    <TelegramOfficialIcon size={18} />
                    <span>Telegram</span>
                  </a>
                </div>
                <div className={styles.channelsRowCompact}>
                  <a
                    className={styles.channelLink}
                    href={whatsappChannelUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-contact-channel="whatsapp_channel"
                  >
                    <WhatsAppOfficialIcon size={13} />
                    <span>WhatsApp Channel ↗</span>
                  </a>
                  <a
                    className={styles.channelLink}
                    href={telegramChannelUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-contact-channel="telegram_channel"
                  >
                    <TelegramOfficialIcon size={13} />
                    <span>Telegram Channel ↗</span>
                  </a>
                </div>
              </div>
            ) : null}

            <div className={styles.utilityBar} data-conversation-utility-bar="true">
              <button
                type="button"
                className={utilityDrawer === "quick" ? `${styles.utilityPill} ${styles.utilityPillActive}` : styles.utilityPill}
                onClick={() => setUtilityDrawer((prev) => (prev === "quick" ? "none" : "quick"))}
                data-action-quick-questions="true"
              >
                Quick questions
              </button>
              <button
                type="button"
                className={utilityDrawer === "contact" ? `${styles.utilityPill} ${styles.utilityPillActive}` : styles.utilityPill}
                onClick={() => setUtilityDrawer((prev) => (prev === "contact" ? "none" : "contact"))}
                data-action-contact-us="true"
              >
                Contact us
              </button>
              <button
                type="button"
                className={styles.utilityClear}
                onClick={handleClearChat}
                data-action-clear-chat="true"
              >
                Clear chat
              </button>
            </div>
          </div>
        ) : null}

        {/* 4. Fixed Bottom Composer */}
        <form className={styles.composer} onSubmit={handleFormSubmit} aria-label="Send a support message">
          <textarea
            ref={textareaRef}
            className={styles.composerInput}
            rows={1}
            maxLength={MAX_INPUT_CHARS}
            value={inputValue}
            onChange={(event) => setInputValue(event.target.value)}
            onKeyDown={handleTextareaKeyDown}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
            placeholder="Type your question…"
            aria-label="Type your question"
            autoComplete="off"
          />
          <button
            type="submit"
            className={styles.composerSend}
            aria-label="Send message"
            disabled={!inputValue.trim()}
          >
            <SendArrowIcon />
          </button>
        </form>
      </div>
    </>
  );
}

function QuickTopicIcon({ id }: { id: QuickQuestionId }) {
  const common = {
    className: styles.quickIcon,
    width: 15,
    height: 15,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };
  switch (id) {
    case "track-order":
      return (
        <svg {...common}>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
      );
    case "delivery-time":
      return (
        <svg {...common}>
          <path d="M10 17h4V5H2v12h3" />
          <path d="M14 8h4l4 4v5h-3" />
          <circle cx="7.5" cy="17.5" r="2.5" />
          <circle cx="17.5" cy="17.5" r="2.5" />
        </svg>
      );
    case "size-fit":
      return (
        <svg {...common}>
          <path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.4 2.4 0 0 1 0-3.4l2.6-2.6a2.4 2.4 0 0 1 3.4 0Z" />
          <path d="m7.5 10.5 2-2M10.5 13.5l2-2M13.5 16.5l2-2" />
        </svg>
      );
    case "how-to-order":
      return (
        <svg {...common}>
          <path d="M6 7h12l-1 13H7L6 7Z" />
          <path d="M9 7a3 3 0 0 1 6 0" />
        </svg>
      );
    case "payment-methods":
      return (
        <svg {...common}>
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <path d="M2 10h20" />
        </svg>
      );
    case "returns-exchanges":
      return (
        <svg {...common}>
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
        </svg>
      );
  }
}

function WhatsAppOfficialIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="#16A34A" aria-hidden="true">
      <path d="M12 2a10 10 0 0 0-8.52 15.27L2 22l4.86-1.27A10 10 0 1 0 12 2Zm0 18.13a8.1 8.1 0 0 1-4.13-1.13l-.3-.18-2.88.76.77-2.81-.19-.29A8.13 8.13 0 1 1 12 20.13Zm4.46-6.09c-.24-.12-1.45-.72-1.67-.8-.22-.08-.39-.12-.55.12-.16.24-.63.8-.78.96-.14.16-.29.18-.53.06-.24-.12-1.03-.38-1.96-1.21-.72-.65-1.21-1.45-1.36-1.69-.14-.24-.01-.37.11-.49.11-.11.24-.29.36-.43.12-.14.16-.24.24-.4.08-.16.04-.3-.02-.42-.06-.12-.55-1.32-.75-1.81-.2-.48-.4-.41-.55-.42h-.47c-.16 0-.42.06-.64.3-.22.24-.84.82-.84 2.01 0 1.18.86 2.32.98 2.48.12.16 1.69 2.58 4.1 3.62.57.25 1.02.39 1.37.5.57.18 1.1.16 1.51.1.46-.07 1.45-.59 1.65-1.16.2-.57.2-1.06.14-1.16-.06-.1-.22-.16-.46-.28Z" />
    </svg>
  );
}

function TelegramOfficialIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="#229ED9" aria-hidden="true">
      <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.64 6.8-1.58 7.44c-.12.53-.43.66-.87.41l-2.4-1.77-1.16 1.12c-.13.13-.24.24-.49.24l.17-2.45 4.46-4.03c.19-.17-.04-.27-.3-.1l-5.51 3.47-2.37-.74c-.52-.16-.53-.52.11-.77l9.26-3.57c.43-.16.81.1.64.8Z" />
    </svg>
  );
}

function ResetIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  );
}

function SendArrowIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </svg>
  );
}

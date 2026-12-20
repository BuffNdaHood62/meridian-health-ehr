import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  Inbox, Star, Send, Archive, Search, Mail, AlertCircle, FlaskConical,
  UserRound, Server, ClipboardList, CornerUpLeft,
} from "lucide-react";
import { PageHeader } from "../components/ui/PageHeader";
import { Card } from "../components/ui/Card";
import { Avatar } from "../components/ui/Avatar";
import { Badge, type Tone } from "../components/ui/Badge";
import { Modal } from "../components/ui/Modal";
import { ErrorNote } from "../components/ui/ErrorNote";
import {
  loadMessageBroadcastScopes,
  loadMessageThread,
  loadMessageThreads,
  markMessageThreadRead,
  searchMessageRecipients,
  sendThreadMessage,
} from "../data/api";
import type {
  Message,
  MessageBroadcastScopeOption,
  MessageRecipient,
  MessageThreadDetail,
  MessageThreadSummary,
} from "../types";
import { formatDateTime } from "../utils/format";
import { cn } from "../utils/cn";
import { useAuth } from "../auth";

const categoryIcon: Record<string, React.ElementType> = {
  Patient: UserRound, Lab: FlaskConical, Referral: ClipboardList, System: Server, Staff: Mail,
};
const priorityTone: Record<string, Tone> = { Urgent: "red", High: "amber", Normal: "slate" };
const avatarColorFor = (m: { priority: string; sent?: boolean }) =>
  m.sent ? "#13726c" : m.priority === "Urgent" ? "#e11d48" : m.priority === "High" ? "#b45309" : "#13726c";

const ROLE_PLURALS: Record<string, string> = {
  doctor: "Doctors", nurse: "Nurses", reception: "Reception", admin: "Admins", lab: "Lab",
};

const inputCls =
  "w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 shadow-sm outline-none transition-[border-color,box-shadow,background-color] duration-200 placeholder:text-slate-500 focus:border-brand-400 focus:bg-white focus:ring-2 focus:ring-brand-100";

type Draft = {
  mode: "people" | "broadcast";
  recipients: MessageRecipient[];
  recipientQuery: string;
  broadcastScope: string;
  /** Set when replying inside an existing conversation. */
  threadId: string | null;
  category: Message["category"];
  priority: Message["priority"];
  subject: string;
  body: string;
};
type DraftErrors = Partial<Record<"recipients" | "broadcastScope" | "subject" | "body", string>>;

const emptyDraft: Draft = {
  mode: "people",
  recipients: [],
  recipientQuery: "",
  broadcastScope: "",
  threadId: null,
  category: "Staff",
  priority: "Normal",
  subject: "",
  body: "",
};

export default function Messages() {
  const { currentUser } = useAuth();
  const myId = currentUser?.id ?? "";

  const [threads, setThreads] = useState<MessageThreadSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [folder, setFolder] = useState("Inbox");
  const [query, setQuery] = useState("");

  const [viewingId, setViewingId] = useState<string | null>(null);
  const [viewingThread, setViewingThread] = useState<MessageThreadDetail | null>(null);
  const [viewingLoading, setViewingLoading] = useState(false);
  const [viewingError, setViewingError] = useState("");

  const [composeOpen, setComposeOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");

  const [suggestions, setSuggestions] = useState<MessageRecipient[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [recipientFocused, setRecipientFocused] = useState(false);
  const [scopeOptions, setScopeOptions] = useState<MessageBroadcastScopeOption[]>([]);
  const [scopeError, setScopeError] = useState("");

  const mounted = useRef(true);
  const viewingIdRef = useRef<string | null>(null);
  viewingIdRef.current = viewingId;
  // Last message the open popup has already accounted for; a newer received
  // message during polling advances the server read watermark the same way.
  const lastSeenMessageId = useRef<string | null>(null);

  // Conversations, refreshed on mount, on focus and while the tab is visible.
  const refresh = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const next = await loadMessageThreads();
      if (!mounted.current) return;
      setThreads(next);
      if (!silent) setError(null);
    } catch (e) {
      if (!mounted.current) return;
      setError(e instanceof Error ? e.message : "Failed to load messages");
    } finally {
      if (mounted.current && !silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh(false);
    const tick = () => {
      if (document.visibilityState === "visible") void refresh(true);
    };
    const interval = window.setInterval(tick, 5000);
    window.addEventListener("focus", tick);
    return () => {
      mounted.current = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", tick);
    };
  }, [refresh]);

  // Keep an open conversation near-real-time while it is on screen.
  useEffect(() => {
    if (!viewingId) return;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      const id = viewingIdRef.current;
      if (!id) return;
      try {
        const detail = await loadMessageThread(id);
        if (!mounted.current || viewingIdRef.current !== id) return;
        setViewingThread(detail);
        const latest = detail.messages[detail.messages.length - 1];
        if (latest && !latest.sent && latest.id !== lastSeenMessageId.current) {
          lastSeenMessageId.current = latest.id;
          await markMessageThreadRead(id);
          if (!mounted.current || viewingIdRef.current !== id) return;
          setThreads((prev) =>
            prev.map((x) => (x.id === id ? { ...x, unreadCount: 0 } : x))
          );
        }
      } catch {
        // Transient poll failure: the next tick or the list refresh retries.
      }
    };
    const interval = window.setInterval(tick, 5000);
    return () => window.clearInterval(interval);
  }, [viewingId]);

  // Broadcast audiences come from the server so the offered scopes match RLS.
  useEffect(() => {
    if (!composeOpen) return;
    let active = true;
    setScopeError("");
    loadMessageBroadcastScopes()
      .then((options) => {
        if (active) setScopeOptions(options);
      })
      .catch((e) => {
        if (active) setScopeError(e instanceof Error ? e.message : "Could not load broadcast audiences");
      });
    return () => {
      active = false;
    };
  }, [composeOpen]);

  // Recipient autocomplete: debounced server search; stale responses dropped.
  useEffect(() => {
    if (!composeOpen || draft.threadId || draft.mode !== "people") {
      setSuggestions([]);
      setSearching(false);
      setSearchError("");
      return;
    }
    const q = draft.recipientQuery.trim();
    if (!q) {
      setSuggestions([]);
      setSearching(false);
      setSearchError("");
      return;
    }
    let active = true;
    setSearching(true);
    setSearchError("");
    const selected = new Set(draft.recipients.map((r) => r.id));
    const handle = window.setTimeout(() => {
      searchMessageRecipients(q)
        .then((rows) => {
          if (!active) return;
          setSuggestions(rows.filter((r) => r.id !== myId && !selected.has(r.id)));
        })
        .catch((e) => {
          if (!active) return;
          setSuggestions([]);
          setSearchError(e instanceof Error ? e.message : "Recipient search failed");
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(handle);
    };
  }, [composeOpen, draft.threadId, draft.mode, draft.recipientQuery, draft.recipients, myId]);

  const folders = useMemo(
    () => [
      { label: "Inbox", icon: Inbox, count: threads.filter((t) => t.receivedCount > 0).length },
      { label: "Unread", icon: Mail, count: threads.reduce((n, t) => n + t.unreadCount, 0) },
      { label: "Urgent", icon: AlertCircle, count: threads.filter((t) => t.hasUrgent).length },
      { label: "Starred", icon: Star, count: 0 },
      { label: "Sent", icon: Send, count: threads.filter((t) => t.sentCount > 0).length },
      { label: "Archive", icon: Archive, count: 0 },
    ],
    [threads]
  );

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return threads.filter((t) => {
      if (!t.lastMessage) return false;
      const lm = t.lastMessage;
      const label = threadRecipientLabel(t, myId).toLowerCase();
      const matchesQuery =
        !q ||
        t.subject.toLowerCase().includes(q) ||
        lm.from.toLowerCase().includes(q) ||
        label.includes(q) ||
        lm.preview.toLowerCase().includes(q) ||
        t.participants.some(
          (p) => p.name.toLowerCase().includes(q) || p.roles.some((r) => r.toLowerCase().includes(q))
        );
      const matchesFolder =
        (folder === "Inbox" && t.receivedCount > 0) ||
        (folder === "Unread" && t.unreadCount > 0) ||
        (folder === "Urgent" && t.hasUrgent) ||
        (folder === "Starred" && false) ||
        (folder === "Sent" && t.sentCount > 0) ||
        (folder === "Archive" && false);
      return matchesQuery && matchesFolder;
    });
  }, [threads, query, folder, myId]);

  const viewingSummary = viewingId ? threads.find((t) => t.id === viewingId) ?? null : null;
  const totalUnread = threads.reduce((n, t) => n + t.unreadCount, 0);

  const openThread = async (t: MessageThreadSummary) => {
    setViewingId(t.id);
    setViewingThread(null);
    setViewingError("");
    setViewingLoading(true);
    lastSeenMessageId.current = null;
    try {
      const detail = await loadMessageThread(t.id);
      if (!mounted.current) return;
      const latest = detail.messages[detail.messages.length - 1];
      lastSeenMessageId.current = latest?.id ?? null;
      setViewingThread(detail);
      if (t.unreadCount > 0) {
        await markMessageThreadRead(t.id);
        if (!mounted.current) return;
        setThreads((prev) => prev.map((x) => (x.id === t.id ? { ...x, unreadCount: 0 } : x)));
      }
    } catch (e) {
      if (mounted.current) {
        setViewingError(e instanceof Error ? e.message : "Could not load conversation");
      }
    } finally {
      if (mounted.current) setViewingLoading(false);
    }
  };

  const closeThread = () => {
    setViewingId(null);
    setViewingThread(null);
    setViewingError("");
  };

  const resetDraft = (preset?: Partial<Draft>) => {
    setDraft({ ...emptyDraft, ...preset });
    setErrors({});
    setSendError("");
    setSuggestions([]);
    setSearchError("");
    setRecipientFocused(false);
  };

  const startCompose = (preset?: Partial<Draft>) => {
    closeThread();
    resetDraft(preset);
    setComposeOpen(true);
  };

  const closeCompose = () => {
    setComposeOpen(false);
    resetDraft();
  };

  const addRecipient = (r: MessageRecipient) => {
    setDraft((d) => {
      if (d.recipients.some((x) => x.id === r.id)) return d;
      return { ...d, recipients: [...d.recipients, r], recipientQuery: "" };
    });
    setSuggestions([]);
  };

  const removeRecipient = (id: string) => {
    setDraft((d) => ({ ...d, recipients: d.recipients.filter((r) => r.id !== id) }));
  };

  const onRecipientKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (suggestions.length) addRecipient(suggestions[0]);
      return;
    }
    if (e.key === "Backspace" && !draft.recipientQuery && draft.recipients.length && !draft.threadId) {
      removeRecipient(draft.recipients[draft.recipients.length - 1].id);
      return;
    }
    if (e.key === "Escape") {
      setSuggestions([]);
      setRecipientFocused(false);
    }
  };

  const send = async () => {
    const next: DraftErrors = {};
    if (!draft.subject.trim()) next.subject = "Subject is required.";
    if (!draft.body.trim()) next.body = "Write a message before sending.";
    if (!draft.threadId) {
      if (draft.mode === "broadcast") {
        if (!draft.broadcastScope) next.broadcastScope = "Choose who receives this broadcast.";
      } else if (draft.recipients.length === 0) {
        next.recipients = "Add at least one recipient.";
      }
    }
    if (Object.keys(next).length) {
      setErrors(next);
      return;
    }

    setSending(true);
    setSendError("");
    const outcome = await sendThreadMessage({
      subject: draft.subject.trim(),
      body: draft.body.trim(),
      priority: draft.priority,
      category: draft.category,
      recipientIds:
        draft.mode === "people" && !draft.threadId ? draft.recipients.map((r) => r.id) : [],
      broadcastScope:
        draft.mode === "broadcast" && !draft.threadId ? draft.broadcastScope : null,
      threadId: draft.threadId,
    });
    if (!mounted.current) return;
    setSending(false);
    if (outcome.error || !outcome.result) {
      setSendError(`Could not send: ${outcome.error ?? "Send failed"}`);
      return;
    }
    setFolder("Sent");
    setComposeOpen(false);
    resetDraft();
    await refresh(true);
  };

  const replyInThread = (thread: MessageThreadDetail) => {
    const lastMsg = thread.messages[thread.messages.length - 1];
    const others = thread.participants.filter((p) => !isSelf(p, myId));
    startCompose({
      mode: "people",
      recipients: others,
      threadId: thread.id,
      subject: thread.subject.startsWith("Re:") ? thread.subject : `Re: ${thread.subject}`,
      category: lastMsg?.category ?? "Staff",
      priority: lastMsg?.priority ?? "Normal",
    });
  };

  const readingLabel = viewingThread
    ? threadRecipientLabel(viewingThread, myId)
    : viewingSummary
      ? threadRecipientLabel(viewingSummary, myId)
      : "";
  const viewingLast = viewingThread?.messages[viewingThread.messages.length - 1];
  const chipRecipients = draft.threadId ? draft.recipients.slice(0, 6) : draft.recipients;

  return (
    <div data-testid="messages-page">
      {error && <ErrorNote message={error} testId="messages-error" />}
      {loading && <p className="mb-4 text-sm text-slate-500">Loading messages…</p>}
      <PageHeader
        title="Secure Messages"
        subtitle="Care-team conversations, visible only to their participants."
        actions={
          <button
            onClick={() => startCompose()}
            data-testid="compose-button"
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3 py-2 text-sm font-semibold text-white shadow-sm shadow-brand-200 transition duration-200 hover:bg-brand-700 hover:shadow-md active:scale-[0.98]"
          >
            <PenIcon /> Compose
          </button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[200px_1fr]">
        {/* Folders */}
        <div className="space-y-1">
          {folders.map((f) => (
            <button
              key={f.label}
              onClick={() => setFolder(f.label)}
              className={cn(
                "flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
                folder === f.label ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-100"
              )}
            >
              <span className="flex items-center gap-2.5">
                <f.icon className="h-4 w-4" /> {f.label}
              </span>
              {f.count > 0 && (
                <span className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-bold",
                  folder === f.label ? "bg-brand-200 text-brand-800" : "bg-slate-200 text-slate-600"
                )}>
                  {f.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* List (full width — reading happens in a popup, see below) */}
        <Card className="overflow-hidden">
          <div className="border-b border-slate-100 p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search messages…"
                className={cn(inputCls, "pl-8")}
              />
            </div>
          </div>
          <div className="max-h-[640px] divide-y divide-slate-50 overflow-y-auto">
            {list.map((t) => {
              const m = t.lastMessage;
              if (!m) return null;
              const CatIcon = categoryIcon[m.category] ?? Mail;
              const recipientLabel = threadRecipientLabel(t, myId);
              const unread = t.unreadCount > 0;
              return (
                <button
                  key={t.id}
                  onClick={() => openThread(t)}
                  data-testid="message-item"
                  className="flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors hover:bg-slate-50"
                >
                  <div className="relative">
                    <Avatar
                      initials={initialsFor(m.from)}
                      color={avatarColorFor(m)}
                      size="sm"
                    />
                    {unread && (
                      <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-white bg-brand-500" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className={cn("truncate text-sm", unread ? "font-bold text-slate-900" : "font-medium text-slate-700")}>
                        {m.sent ? `To: ${recipientLabel}` : m.from}
                      </p>
                      <span className="shrink-0 text-[11px] text-slate-500">{formatDateTime(m.time)}</span>
                    </div>
                    <p className={cn("truncate text-xs", unread ? "font-semibold text-slate-700" : "text-slate-500")}>{t.subject}</p>
                    <p className="truncate text-xs text-slate-500">{m.preview}</p>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500">
                        <CatIcon className="h-3 w-3" />
                        {t.isBroadcast
                          ? `Broadcast · ${m.category}`
                          : m.sent
                            ? `Sent · ${m.category}`
                            : m.category}
                      </span>
                      {m.priority !== "Normal" && <Badge tone={priorityTone[m.priority]}>{m.priority}</Badge>}
                      {t.unreadCount > 1 && (
                        <span className="rounded-full bg-brand-100 px-1.5 py-0.5 text-[10px] font-bold text-brand-700">
                          {t.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
            {list.length === 0 && (
              <div className="flex flex-col items-center px-4 py-12 text-center">
                <Mail className="mb-2 h-8 w-8 text-slate-300" />
                <p className="text-sm text-slate-500">No messages in this folder</p>
              </div>
            )}
          </div>
        </Card>
      </div>

      <p className="mt-4 text-center text-xs text-slate-500">
        <span className="font-semibold text-slate-500">{totalUnread} unread</span> · Sent inside your care-team workspace — do not paste client details into external email
      </p>

      {/* ---- Reading popup: conversation history in chronological order ---- */}
      <Modal
        open={!!viewingId}
        onClose={closeThread}
        title={viewingThread?.subject ?? viewingSummary?.subject ?? "Conversation"}
        description={readingLabel || undefined}
        size="lg"
      >
        {viewingLoading && !viewingThread && (
          <p className="px-5 py-6 text-sm text-slate-500">Loading conversation…</p>
        )}
        {viewingError && (
          <p role="alert" data-testid="thread-error" className="px-5 py-4 text-xs font-medium text-rose-600">
            {viewingError}
          </p>
        )}
        {viewingThread && (
          <div className="flex flex-col">
            <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-4">
              <Avatar
                initials={initialsFor(viewingLast?.from ?? "You")}
                color={viewingLast ? avatarColorFor(viewingLast) : "#13726c"}
                size="md"
              />
              <div className="flex-1">
                <p className="text-sm font-semibold text-slate-900">{readingLabel}</p>
                <p className="text-xs text-slate-500">
                  {viewingThread.participantCount} participant{viewingThread.participantCount === 1 ? "" : "s"}
                  {viewingThread.isBroadcast ? " · Broadcast" : " · Conversation"}
                  {viewingLast ? ` · ${formatDateTime(viewingLast.time)}` : ""}
                </p>
              </div>
              {viewingLast && viewingLast.priority !== "Normal" && (
                <Badge tone={priorityTone[viewingLast.priority]} dot>{viewingLast.priority}</Badge>
              )}
            </div>
            <div className="max-h-[50vh] overflow-y-auto" data-testid="thread-messages">
              {viewingThread.messages.map((m) => (
                <div key={m.id} className="border-b border-slate-50 px-5 py-3.5 last:border-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900">
                      {m.sent ? (currentUser?.name ?? "You") : m.from}
                    </p>
                    <span className="shrink-0 text-[11px] text-slate-500">{formatDateTime(m.time)}</span>
                  </div>
                  <p className="text-[11px] text-slate-500">{m.sent ? "You" : m.fromRole}</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{m.body}</p>
                  {m.priority !== "Normal" && (
                    <div className="mt-1.5">
                      <Badge tone={priorityTone[m.priority]} dot>{m.priority}</Badge>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-5 py-4">
              <button
                onClick={() => replyInThread(viewingThread)}
                data-testid="reply-button"
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-700"
              >
                <CornerUpLeft className="h-4 w-4" /> Reply
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ---- Compose popup ---- */}
      <Modal
        open={composeOpen}
        onClose={closeCompose}
        title="New secure message"
        description={
          draft.threadId
            ? "Reply — delivered to this conversation's participants"
            : draft.mode === "broadcast"
              ? "Broadcast — delivered to every eligible member of the chosen audience"
              : "Delivered to named care-team members in this workspace"
        }
        size="lg"
      >
        <div className="compose-stagger space-y-5 px-6 py-6">
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-3">
              <label htmlFor="compose-to" className="block text-xs font-semibold text-slate-800">
                To
              </label>
              {!draft.threadId && (
                <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold text-slate-600">
                  <button
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, mode: "people" }))}
                    data-testid="compose-mode-people"
                    className={cn(
                      "rounded-md px-2 py-1 transition-colors",
                      draft.mode === "people" ? "bg-white text-brand-700 shadow-sm" : "hover:text-slate-900"
                    )}
                  >
                    People
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        mode: "broadcast",
                        broadcastScope: d.broadcastScope || scopeOptions[0]?.scope || "all",
                      }))
                    }
                    data-testid="compose-mode-broadcast"
                    className={cn(
                      "rounded-md px-2 py-1 transition-colors",
                      draft.mode === "broadcast" ? "bg-white text-brand-700 shadow-sm" : "hover:text-slate-900"
                    )}
                  >
                    Broadcast
                  </button>
                </div>
              )}
            </div>

            {draft.mode === "broadcast" && !draft.threadId ? (
              <>
                <select
                  id="compose-to"
                  value={draft.broadcastScope}
                  onChange={(e) => {
                    setDraft((d) => ({ ...d, broadcastScope: e.target.value }));
                    setErrors((er) => ({ ...er, broadcastScope: undefined }));
                  }}
                  aria-invalid={!!errors.broadcastScope}
                  data-testid="compose-broadcast-scope"
                  className={inputCls}
                >
                  <option value="">Choose a broadcast audience</option>
                  {scopeOptions.map((o) => (
                    <option key={o.scope} value={o.scope}>
                      {o.label} ({o.memberCount})
                    </option>
                  ))}
                </select>
                {scopeError && <p className="mt-1.5 text-xs font-medium text-rose-600">{scopeError}</p>}
                {errors.broadcastScope && <p className="mt-1.5 text-xs font-medium text-rose-600">{errors.broadcastScope}</p>}
              </>
            ) : (
              <>
                {chipRecipients.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {chipRecipients.map((r) => (
                      <span key={r.id} className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700">
                        {r.name}
                        {!draft.threadId && (
                          <button
                            type="button"
                            aria-label={`Remove ${r.name}`}
                            onClick={() => removeRecipient(r.id)}
                            data-testid="compose-recipient-remove"
                            className="text-brand-600 transition-colors hover:text-brand-800"
                          >
                            ×
                          </button>
                        )}
                      </span>
                    ))}
                    {draft.threadId && draft.recipients.length > chipRecipients.length && (
                      <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                        +{draft.recipients.length - chipRecipients.length} more
                      </span>
                    )}
                  </div>
                )}
                <div className="relative">
                  <input
                    id="compose-to"
                    value={draft.recipientQuery}
                    disabled={!!draft.threadId}
                    onChange={(e) => setDraft((d) => ({ ...d, recipientQuery: e.target.value }))}
                    onFocus={() => setRecipientFocused(true)}
                    onBlur={() => setRecipientFocused(false)}
                    onKeyDown={onRecipientKeyDown}
                    placeholder={draft.threadId ? "Replying in this conversation" : "Search name, email or role"}
                    aria-invalid={!!errors.recipients}
                    autoComplete="off"
                    data-testid="compose-to"
                    className={cn(inputCls, draft.threadId && "cursor-not-allowed bg-slate-50 text-slate-500")}
                  />
                  {recipientFocused && !draft.threadId && draft.recipientQuery.trim() && (
                    <div
                      className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg"
                      data-testid="compose-recipient-suggestions"
                    >
                      {searching && <p className="px-3 py-2.5 text-xs text-slate-500">Searching…</p>}
                      {!searching && suggestions.length === 0 && !searchError && (
                        <p className="px-3 py-2.5 text-xs text-slate-500">No matching care-team members</p>
                      )}
                      {!searching && suggestions.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => addRecipient(r)}
                          data-testid="compose-recipient-option"
                          className="flex min-h-11 w-full items-center px-3 py-2.5 text-left transition-colors hover:bg-slate-50"
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium text-slate-800">{r.name}</span>
                            <span className="block truncate text-xs text-slate-500">
                              {[r.email, formatRoles(r.roles)].filter(Boolean).join(" · ") || "Care-team member"}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {searchError && <p className="mt-1.5 text-xs font-medium text-rose-600">{searchError}</p>}
                {errors.recipients && <p className="mt-1.5 text-xs font-medium text-rose-600">{errors.recipients}</p>}
              </>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="compose-category" className="mb-1.5 block text-xs font-semibold text-slate-800">
                Category
              </label>
              <select
                id="compose-category"
                value={draft.category}
                onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value as Draft["category"] }))}
                data-testid="compose-category"
                className={inputCls}
              >
                <option value="Staff">Staff</option>
                <option value="Patient">Patient</option>
                <option value="Lab">Lab</option>
                <option value="Referral">Referral</option>
                <option value="System">System</option>
              </select>
            </div>
            <div>
              <label htmlFor="compose-priority" className="mb-1.5 block text-xs font-semibold text-slate-800">
                Priority
              </label>
              <select
                id="compose-priority"
                value={draft.priority}
                onChange={(e) => setDraft((d) => ({ ...d, priority: e.target.value as Draft["priority"] }))}
                data-testid="compose-priority"
                className={inputCls}
              >
                <option value="Normal">Normal</option>
                <option value="High">High</option>
                <option value="Urgent">Urgent</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="compose-subject" className="mb-1.5 block text-xs font-semibold text-slate-800">
              Subject
            </label>
            <input
              id="compose-subject"
              value={draft.subject}
              onChange={(e) => setDraft((d) => ({ ...d, subject: e.target.value }))}
              placeholder="Subject"
              aria-invalid={!!errors.subject}
              data-testid="compose-subject"
              className={inputCls}
            />
            {errors.subject && <p className="mt-1.5 text-xs font-medium text-rose-600">{errors.subject}</p>}
          </div>

          <div>
            <label htmlFor="compose-body" className="mb-1.5 block text-xs font-semibold text-slate-800">
              Message
            </label>
            <textarea
              id="compose-body"
              value={draft.body}
              onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
              rows={6}
              placeholder="Write your message…"
              aria-invalid={!!errors.body}
              data-testid="compose-body"
              className={cn(inputCls, "resize-y")}
            />
            {errors.body && <p className="mt-1.5 text-xs font-medium text-rose-600">{errors.body}</p>}
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-6 py-4">
          {sendError && (
            <p role="alert" data-testid="compose-send-error" className="mr-auto text-xs font-medium text-rose-600">
              {sendError}
            </p>
          )}
          <button
            onClick={closeCompose}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition duration-200 hover:bg-slate-50 active:scale-[0.98]"
          >
            Cancel
          </button>
          <button
            onClick={send}
            disabled={sending}
            data-testid="compose-send"
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-brand-200 transition duration-200 hover:bg-brand-700 hover:shadow-md active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Send className="h-4 w-4" /> {sending ? "Sending…" : "Send"}
          </button>
        </div>
      </Modal>
    </div>
  );
}

function PenIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function initialsFor(name: string): string {
  return name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatRoles(roles: string[]): string {
  return roles.map((r) => capitalize(r)).join(" · ");
}

function scopeLabel(scope: string | null): string {
  if (!scope || scope === "all") return "All workspace members";
  const role = scope.startsWith("role:") ? scope.slice(5) : "";
  return ROLE_PLURALS[role] ?? "Workspace members";
}

function isSelf(p: MessageRecipient, myId: string): boolean {
  // "demo-me" is the fixture stand-in for the signed-in demo account.
  return (!!myId && p.id === myId) || p.id === "demo-me" || p.name === "You";
}

function threadRecipientLabel(
  t: {
    isBroadcast: boolean;
    broadcastScope: string | null;
    participantCount: number;
    participants: MessageRecipient[];
  },
  myId: string
): string {
  if (t.isBroadcast) {
    // participantCount includes the sender; the audience is everyone else.
    const audience = Math.max(t.participantCount - 1, 0);
    return `${scopeLabel(t.broadcastScope)} (${audience})`;
  }
  const others = t.participants.filter((p) => !isSelf(p, myId));
  const names = (others.length ? others : t.participants).map((p) => p.name);
  if (!names.length) {
    return t.participantCount > 0 ? `${t.participantCount} participants` : "Conversation";
  }
  const shown = names.slice(0, 3).join(", ");
  return names.length > 3 ? `${shown} +${names.length - 3}` : shown;
}

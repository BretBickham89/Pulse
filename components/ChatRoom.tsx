import { FormEvent, useEffect, useMemo, useState } from "react";
import { ChatMessage, useSocket } from "../client/hooks/useSocket";

interface ChatRoomProps {
  roomId: string;
  currentUser: {
    userId: string;
    username: string;
  };
  serverUrl?: string;
}

function formatTimestamp(timestamp: string): string {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

export function ChatRoom({ roomId, currentUser, serverUrl }: ChatRoomProps) {
  const [draft, setDraft] = useState("");
  const { userId, username } = currentUser;
  const {
    isConnected,
    isLoadingHistory,
    messages,
    typingUsers,
    joinRoom,
    leaveRoom,
    sendMessage,
    setTyping,
    loadRoomHistory,
  } = useSocket(serverUrl);

  useEffect(() => {
    void loadRoomHistory(roomId);
    joinRoom({ roomId, userId, username });

    return () => {
      setTyping({ roomId, userId, username, isTyping: false });
      leaveRoom({ roomId, userId, username });
    };
  }, [joinRoom, leaveRoom, loadRoomHistory, roomId, setTyping, userId, username]);

  const roomMessages = useMemo(
    () => messages.filter((message) => message.roomId === roomId),
    [messages, roomId],
  );

  const activeTypers = typingUsers.filter(
    (entry) => entry.roomId === roomId && entry.userId !== currentUser.userId,
  );

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const trimmedDraft = draft.trim();
    if (!trimmedDraft) {
      return;
    }

    sendMessage({
      roomId,
      text: trimmedDraft,
      userId,
      username,
    });

    setTyping({ roomId, userId, username, isTyping: false });
    setDraft("");
  };

  const handleDraftChange = (value: string) => {
    setDraft(value);
    setTyping({ roomId, userId, username, isTyping: value.trim().length > 0 });
  };

  return (
    <section className="flex h-full flex-col rounded-3xl border border-slate-200 bg-white shadow-xl shadow-slate-200/60">
      <header className="border-b border-slate-100 px-6 py-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-slate-400">
              Pulse Room
            </p>
            <h2 className="text-xl font-semibold text-slate-900">{roomId}</h2>
          </div>
          <span
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              isConnected
                ? "bg-emerald-100 text-emerald-700"
                : "bg-amber-100 text-amber-700"
            }`}
          >
            {isConnected ? "Live" : "Reconnecting"}
          </span>
        </div>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto px-6 py-5">
        {isLoadingHistory ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-sm text-slate-500">
            Loading room history...
          </div>
        ) : roomMessages.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-sm text-slate-500">
            No messages yet. Start the conversation.
          </div>
        ) : (
          roomMessages.map((message: ChatMessage) => {
            const isCurrentUser = message.userId === userId;

            return (
              <article
                key={message.id}
                className={`max-w-[85%] rounded-2xl px-4 py-3 ${
                  isCurrentUser
                    ? "ml-auto bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-900"
                }`}
              >
                <div className="mb-1 flex items-center justify-between gap-3 text-xs">
                  <span className="font-semibold">{message.username}</span>
                  <span className={isCurrentUser ? "text-slate-300" : "text-slate-500"}>
                    {formatTimestamp(message.createdAt)}
                  </span>
                </div>
                <p className="text-sm leading-6">{message.text}</p>
              </article>
            );
          })
        )}
      </div>

      <div className="min-h-8 px-6 text-sm text-slate-500">
        {activeTypers.length > 0
          ? `${activeTypers.map((user) => user.username).join(", ")} typing...`
          : ""}
      </div>

      <form onSubmit={handleSubmit} className="border-t border-slate-100 px-6 py-4">
        <div className="flex gap-3">
          <input
            value={draft}
            onChange={(event) => handleDraftChange(event.target.value)}
            placeholder="Type a message..."
            className="flex-1 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-slate-400 focus:bg-white"
          />
          <button
            type="submit"
            className="rounded-2xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-700"
          >
            Send
          </button>
        </div>
      </form>
    </section>
  );
}

import { RoomUser } from "../client/hooks/useSocket";

interface OnlineUsersProps {
  users: RoomUser[];
  roomId: string;
}

export function OnlineUsers({ users, roomId }: OnlineUsersProps) {
  return (
    <aside className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xl shadow-slate-200/60">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-slate-400">
            Presence
          </p>
          <h3 className="text-lg font-semibold text-slate-900">Online Users</h3>
        </div>
        <span className="rounded-full bg-sky-100 px-3 py-1 text-xs font-semibold text-sky-700">
          {users.length} live
        </span>
      </div>

      <p className="mb-4 text-sm text-slate-500">Currently active in {roomId}</p>

      <div className="space-y-3">
        {users.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-5 text-sm text-slate-500">
            No active users in this room yet.
          </div>
        ) : (
          users.map((user) => (
            <div
              key={user.userId}
              className="flex items-center gap-3 rounded-2xl bg-slate-50 px-4 py-3"
            >
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
              <span className="text-sm font-medium text-slate-800">{user.username}</span>
            </div>
          ))
        )}
      </div>
    </aside>
  );
}


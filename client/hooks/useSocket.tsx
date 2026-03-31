import { useEffect, useMemo, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";

export interface ChatMessage {
  id: string;
  roomId: string;
  userId: string;
  username: string;
  text: string;
  createdAt: string;
}

export interface RoomUser {
  userId: string;
  username: string;
}

export interface TypingState {
  roomId: string;
  userId: string;
  username: string;
  isTyping: boolean;
}

interface JoinRoomPayload {
  roomId: string;
  userId: string;
  username: string;
}

interface SendMessagePayload extends JoinRoomPayload {
  text: string;
}

interface TypingPayload extends JoinRoomPayload {
  isTyping: boolean;
}

interface UseSocketState {
  isConnected: boolean;
  isLoadingHistory: boolean;
  messages: ChatMessage[];
  onlineUsers: RoomUser[];
  typingUsers: TypingState[];
}

const SOCKET_PATH = "/socket.io";

export interface UseSocketResult extends UseSocketState {
  socket: Socket | null;
  sendMessage: (payload: SendMessagePayload) => void;
  joinRoom: (payload: JoinRoomPayload) => void;
  leaveRoom: (payload: JoinRoomPayload) => void;
  setTyping: (payload: TypingPayload) => void;
  clearMessages: () => void;
  loadRoomHistory: (roomId: string, limit?: number) => Promise<void>;
}

export function useSocket(serverUrl?: string): UseSocketResult {
  const [state, setState] = useState<UseSocketState>({
    isConnected: false,
    isLoadingHistory: false,
    messages: [],
    onlineUsers: [],
    typingUsers: [],
  });

  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    const socket = io(serverUrl ?? "", {
      path: SOCKET_PATH,
      transports: ["websocket"],
    });

    socketRef.current = socket;

    socket.on("connect", () => {
      setState((current) => ({ ...current, isConnected: true }));
    });

    socket.on("disconnect", () => {
      setState((current) => ({ ...current, isConnected: false }));
    });

    socket.on("message", (message: ChatMessage) => {
      setState((current) => ({
        ...current,
        messages: [...current.messages, message],
      }));
    });

    socket.on("roomUsers", (users: RoomUser[]) => {
      setState((current) => ({ ...current, onlineUsers: users }));
    });

    socket.on("typing", (typingState: TypingState) => {
      setState((current) => {
        const withoutUser = current.typingUsers.filter(
          (entry) => entry.userId !== typingState.userId || entry.roomId !== typingState.roomId,
        );

        return {
          ...current,
          typingUsers: typingState.isTyping
            ? [...withoutUser, typingState]
            : withoutUser,
        };
      });
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [serverUrl]);

  const actions = useMemo(
    () => ({
      sendMessage: (payload) => {
        socketRef.current?.emit("message", payload);
      },
      joinRoom: (payload) => {
        socketRef.current?.emit("joinRoom", payload);
      },
      leaveRoom: (payload) => {
        socketRef.current?.emit("leaveRoom", payload);
      },
      setTyping: (payload) => {
        socketRef.current?.emit("typing", payload);
      },
      clearMessages: () => {
        setState((current) => ({ ...current, messages: [] }));
      },
      loadRoomHistory: async (roomId: string, limit = 30) => {
        const baseUrl = serverUrl ?? window.location.origin;

        setState((current) => ({ ...current, isLoadingHistory: true }));

        try {
          const response = await fetch(
            `${baseUrl}/api/rooms/${encodeURIComponent(roomId)}/messages?limit=${limit}`,
          );
          const data = (await response.json()) as { messages: ChatMessage[] };

          setState((current) => ({
            ...current,
            isLoadingHistory: false,
            messages: data.messages,
          }));
        } catch (_error) {
          setState((current) => ({
            ...current,
            isLoadingHistory: false,
          }));
        }
      },
    }),
    [serverUrl],
  );

  return {
    ...state,
    socket: socketRef.current,
    ...actions,
  };
}

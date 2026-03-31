const { Server } = require("socket.io");

function buildRoomUserPayload(roomRegistry, roomId) {
  return Array.from(roomRegistry.get(roomId)?.values() ?? []);
}

function createMessage(payload) {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    roomId: payload.roomId,
    userId: payload.userId,
    username: payload.username,
    text: payload.text,
    createdAt: new Date().toISOString(),
  };
}

function createPulseServer(httpServer, options = {}) {
  const { messageStore, ...serverOptions } = options;
  const io = new Server(httpServer, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"],
    },
    ...serverOptions,
  });

  const roomRegistry = new Map();

  const syncRoomUsers = (roomId) => {
    io.to(roomId).emit("roomUsers", buildRoomUserPayload(roomRegistry, roomId));
  };

  io.on("connection", (socket) => {
    socket.on("joinRoom", ({ roomId, userId, username }) => {
      socket.join(roomId);
      socket.data.roomId = roomId;
      socket.data.userId = userId;
      socket.data.username = username;

      const users = roomRegistry.get(roomId) ?? new Map();
      users.set(socket.id, { userId, username });
      roomRegistry.set(roomId, users);

      syncRoomUsers(roomId);
    });

    socket.on("leaveRoom", ({ roomId, userId }) => {
      socket.leave(roomId);

      const users = roomRegistry.get(roomId);
      if (users) {
        users.delete(socket.id);
        if (users.size === 0) {
          roomRegistry.delete(roomId);
        }
      }

      socket.to(roomId).emit("typing", {
        roomId,
        userId,
        username: socket.data.username,
        isTyping: false,
      });

      syncRoomUsers(roomId);
    });

    socket.on("typing", ({ roomId, userId, username, isTyping }) => {
      socket.to(roomId).emit("typing", {
        roomId,
        userId,
        username,
        isTyping,
      });
    });

    socket.on("message", async (payload) => {
      const message = createMessage(payload);
      await messageStore?.saveMessage(message);
      socket.to(payload.roomId).emit("message", message);
      socket.emit("message", message);
    });

    socket.on("disconnect", () => {
      const { roomId, userId, username } = socket.data;
      if (!roomId) {
        return;
      }

      const users = roomRegistry.get(roomId);
      if (users) {
        users.delete(socket.id);
        if (users.size === 0) {
          roomRegistry.delete(roomId);
        }
      }

      socket.to(roomId).emit("typing", {
        roomId,
        userId,
        username,
        isTyping: false,
      });

      syncRoomUsers(roomId);
    });
  });

  return { io, roomRegistry };
}

module.exports = {
  createPulseServer,
};

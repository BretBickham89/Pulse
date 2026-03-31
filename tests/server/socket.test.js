const http = require("http");
const express = require("express");
const { io: createClient } = require("socket.io-client");
const { createPulseServer } = require("../../server/socketServer");

function waitForEvent(socket, eventName) {
  return new Promise((resolve) => {
    socket.once(eventName, resolve);
  });
}

describe("Pulse socket events", () => {
  let app;
  let httpServer;
  let ioServer;
  let address;

  beforeEach((done) => {
    app = express();
    httpServer = http.createServer(app);
    ({ io: ioServer } = createPulseServer(httpServer, {
      path: "/socket.io",
    }));

    httpServer.listen(() => {
      address = httpServer.address();
      done();
    });
  });

  afterEach((done) => {
    ioServer.close();
    httpServer.close(done);
  });

  function connectClient() {
    return createClient(`http://127.0.0.1:${address.port}`, {
      path: "/socket.io",
      transports: ["websocket"],
      forceNew: true,
    });
  }

  test("broadcasts room membership when users join and leave", async () => {
    const alice = connectClient();
    const bob = connectClient();

    await Promise.all([waitForEvent(alice, "connect"), waitForEvent(bob, "connect")]);

    const aliceRoomUsersAfterJoin = waitForEvent(alice, "roomUsers");
    alice.emit("joinRoom", { roomId: "design", userId: "1", username: "Alice" });
    expect(await aliceRoomUsersAfterJoin).toEqual([{ userId: "1", username: "Alice" }]);

    const bobRoomUsersAfterJoin = waitForEvent(bob, "roomUsers");
    const aliceRoomUsersWithBob = waitForEvent(alice, "roomUsers");
    bob.emit("joinRoom", { roomId: "design", userId: "2", username: "Bob" });

    expect(await bobRoomUsersAfterJoin).toEqual([
      { userId: "1", username: "Alice" },
      { userId: "2", username: "Bob" },
    ]);

    expect(await aliceRoomUsersWithBob).toEqual([
      { userId: "1", username: "Alice" },
      { userId: "2", username: "Bob" },
    ]);

    const aliceRoomUsersAfterLeave = waitForEvent(alice, "roomUsers");
    bob.emit("leaveRoom", { roomId: "design", userId: "2" });

    expect(await aliceRoomUsersAfterLeave).toEqual([{ userId: "1", username: "Alice" }]);

    alice.disconnect();
    bob.disconnect();
  });

  test("broadcasts messages only to peers in the same room", async () => {
    const alice = connectClient();
    const bob = connectClient();
    const charlie = connectClient();

    await Promise.all([
      waitForEvent(alice, "connect"),
      waitForEvent(bob, "connect"),
      waitForEvent(charlie, "connect"),
    ]);

    const aliceRoomUsers = waitForEvent(alice, "roomUsers");
    const bobRoomUsers = waitForEvent(bob, "roomUsers");
    const charlieRoomUsers = waitForEvent(charlie, "roomUsers");

    alice.emit("joinRoom", { roomId: "product", userId: "1", username: "Alice" });
    bob.emit("joinRoom", { roomId: "product", userId: "2", username: "Bob" });
    charlie.emit("joinRoom", { roomId: "engineering", userId: "3", username: "Charlie" });

    await Promise.all([aliceRoomUsers, bobRoomUsers, charlieRoomUsers]);

    const bobMessage = waitForEvent(bob, "message");
    const aliceMessage = waitForEvent(alice, "message");
    const charlieSpy = jest.fn();
    charlie.on("message", charlieSpy);

    alice.emit("message", {
      roomId: "product",
      userId: "1",
      username: "Alice",
      text: "Roadmap review at 3?",
    });

    const [receivedByBob, echoedToAlice] = await Promise.all([bobMessage, aliceMessage]);

    expect(receivedByBob.text).toBe("Roadmap review at 3?");
    expect(echoedToAlice.text).toBe("Roadmap review at 3?");

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(charlieSpy).not.toHaveBeenCalled();

    alice.disconnect();
    bob.disconnect();
    charlie.disconnect();
  });

  test("emits typing updates to room peers and clears them on disconnect", async () => {
    const alice = connectClient();
    const bob = connectClient();

    await Promise.all([waitForEvent(alice, "connect"), waitForEvent(bob, "connect")]);

    const aliceRoomUsers = waitForEvent(alice, "roomUsers");
    const bobRoomUsers = waitForEvent(bob, "roomUsers");

    alice.emit("joinRoom", { roomId: "sales", userId: "1", username: "Alice" });
    bob.emit("joinRoom", { roomId: "sales", userId: "2", username: "Bob" });

    await Promise.all([aliceRoomUsers, bobRoomUsers]);

    const bobTypingStarted = waitForEvent(bob, "typing");
    alice.emit("typing", {
      roomId: "sales",
      userId: "1",
      username: "Alice",
      isTyping: true,
    });

    expect(await bobTypingStarted).toEqual({
      roomId: "sales",
      userId: "1",
      username: "Alice",
      isTyping: true,
    });

    const bobTypingStopped = waitForEvent(bob, "typing");
    alice.disconnect();

    expect(await bobTypingStopped).toEqual({
      roomId: "sales",
      userId: "1",
      username: "Alice",
      isTyping: false,
    });

    bob.disconnect();
  });
});

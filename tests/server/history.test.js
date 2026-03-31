const http = require("http");
const request = require("supertest");
const { createApp } = require("../../server/createApp");
const { createPulseServer } = require("../../server/socketServer");
const { InMemoryMessageStore } = require("../../server/messageStore");

describe("Pulse room history API", () => {
  test("returns recent messages for a room", async () => {
    const messageStore = new InMemoryMessageStore();
    await messageStore.saveMessage({
      id: "m1",
      roomId: "design",
      userId: "1",
      username: "Alice",
      text: "First message",
      createdAt: new Date("2026-03-31T10:00:00.000Z").toISOString(),
    });

    await messageStore.saveMessage({
      id: "m2",
      roomId: "design",
      userId: "2",
      username: "Bob",
      text: "Second message",
      createdAt: new Date("2026-03-31T10:01:00.000Z").toISOString(),
    });

    const app = createApp({ messageStore });

    const response = await request(app).get("/api/rooms/design/messages?limit=10");

    expect(response.status).toBe(200);
    expect(response.body.messages).toHaveLength(2);
    expect(response.body.messages[0].text).toBe("First message");
    expect(response.body.messages[1].text).toBe("Second message");
  });

  test("persists socket messages so they appear in room history", async () => {
    const messageStore = new InMemoryMessageStore();
    const app = createApp({ messageStore });
    const httpServer = http.createServer(app);
    const { io } = createPulseServer(httpServer, {
      path: "/socket.io",
      messageStore,
    });

    await new Promise((resolve) => httpServer.listen(resolve));

    const socketModule = require("socket.io-client");
    const client = socketModule.io(`http://127.0.0.1:${httpServer.address().port}`, {
      path: "/socket.io",
      transports: ["websocket"],
      forceNew: true,
    });

    await new Promise((resolve) => client.once("connect", resolve));

    client.emit("joinRoom", { roomId: "sales", userId: "4", username: "Dana" });
    client.emit("message", {
      roomId: "sales",
      userId: "4",
      username: "Dana",
      text: "Pipeline update",
    });

    await new Promise((resolve) => setTimeout(resolve, 50));

    const response = await request(app).get("/api/rooms/sales/messages");

    expect(response.status).toBe(200);
    expect(response.body.messages).toHaveLength(1);
    expect(response.body.messages[0]).toMatchObject({
      roomId: "sales",
      userId: "4",
      username: "Dana",
      text: "Pipeline update",
    });

    client.disconnect();
    io.close();
    await new Promise((resolve) => httpServer.close(resolve));
  });
});

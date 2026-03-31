const http = require("http");
const { createApp } = require("./createApp");
const { createMessageStore } = require("./messageStore");
const { createPulseServer } = require("./socketServer");

const messageStore = createMessageStore({
  connectionString: process.env.MONGO_URI,
});
const app = createApp({ messageStore });

const server = http.createServer(app);

createPulseServer(server, {
  path: "/socket.io",
  messageStore,
});

const PORT = process.env.PORT || 4000;

async function start() {
  await messageStore.connect();

  server.listen(PORT, () => {
    console.log(`Pulse server listening on port ${PORT}`);
  });
}

start().catch((error) => {
  console.error("Failed to start Pulse server", error);
  process.exit(1);
});

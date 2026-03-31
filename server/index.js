const http = require("http");
const express = require("express");
const { createPulseServer } = require("./socketServer");

const app = express();
app.use(express.json());

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok", service: "pulse-server" });
});

const server = http.createServer(app);

createPulseServer(server, {
  path: "/socket.io",
});

const PORT = process.env.PORT || 4000;

server.listen(PORT, () => {
  console.log(`Pulse server listening on port ${PORT}`);
});


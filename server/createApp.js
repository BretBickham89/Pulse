const express = require("express");

function createApp({ messageStore }) {
  const app = express();
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok", service: "pulse-server" });
  });

  app.get("/api/rooms/:roomId/messages", async (req, res) => {
    const limit = Number.parseInt(req.query.limit, 10) || 30;

    try {
      const messages = await messageStore.getRecentMessages(req.params.roomId, limit);
      res.status(200).json({ messages });
    } catch (error) {
      res.status(500).json({
        error: "Unable to load room history.",
        details: error instanceof Error ? error.message : "Unknown error",
      });
    }
  });

  return app;
}

module.exports = {
  createApp,
};


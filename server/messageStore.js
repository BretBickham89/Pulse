const mongoose = require("mongoose");

const messageSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    roomId: { type: String, required: true, index: true },
    userId: { type: String, required: true },
    username: { type: String, required: true },
    text: { type: String, required: true },
    createdAt: { type: String, required: true },
  },
  {
    versionKey: false,
  },
);

const MessageModel =
  mongoose.models.PulseMessage || mongoose.model("PulseMessage", messageSchema);

class InMemoryMessageStore {
  constructor() {
    this.messagesByRoom = new Map();
  }

  async connect() {
    return this;
  }

  async disconnect() {
    return this;
  }

  async saveMessage(message) {
    const roomMessages = this.messagesByRoom.get(message.roomId) ?? [];
    roomMessages.push(message);
    this.messagesByRoom.set(message.roomId, roomMessages.slice(-50));
    return message;
  }

  async getRecentMessages(roomId, limit = 30) {
    const roomMessages = this.messagesByRoom.get(roomId) ?? [];
    return roomMessages.slice(-limit);
  }
}

class MongoMessageStore {
  constructor(connectionString) {
    this.connectionString = connectionString;
    this.isConnected = false;
  }

  async connect() {
    if (this.isConnected) {
      return this;
    }

    await mongoose.connect(this.connectionString, {
      serverSelectionTimeoutMS: 5000,
    });

    this.isConnected = true;
    return this;
  }

  async disconnect() {
    if (!this.isConnected) {
      return this;
    }

    await mongoose.disconnect();
    this.isConnected = false;
    return this;
  }

  async saveMessage(message) {
    await MessageModel.updateOne({ id: message.id }, message, { upsert: true });
    return message;
  }

  async getRecentMessages(roomId, limit = 30) {
    const documents = await MessageModel.find({ roomId })
      .sort({ createdAt: 1 })
      .limit(limit)
      .lean();

    return documents.map(({ _id, ...message }) => message);
  }
}

function createMessageStore({ connectionString } = {}) {
  if (connectionString) {
    return new MongoMessageStore(connectionString);
  }

  return new InMemoryMessageStore();
}

module.exports = {
  createMessageStore,
  InMemoryMessageStore,
  MongoMessageStore,
};


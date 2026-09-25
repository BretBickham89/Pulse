// Deterministic env for tests. Integration tests use TEST_DATABASE_URL (a disposable DB).
(process.env as Record<string, string>).NODE_ENV = "test";
process.env.ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
process.env.NEXTAUTH_SECRET ??= "test-secret-test-secret-test-secret";
process.env.REDIS_URL ??= "redis://localhost:6379/15";
process.env.LOG_LEVEL = "silent";
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL ??= "postgresql://invalid:invalid@localhost:1/none";

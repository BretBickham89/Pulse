# Changelog

All notable changes to this project will be documented in this file.

The format is based on Keep a Changelog and this project follows Semantic Versioning.

## [0.1.0] - 2026-03-31

### Added

- Socket.io chat server with room join, leave, message, and typing events
- Typed React socket hook for room lifecycle and messaging
- Reusable chat room and online user components
- Server-side event tests for room behavior and broadcasts
- Repository docs describing commit, label, and versioning strategy

## [0.2.0] - 2026-03-31

### Added

- Persistent room history API for loading recent messages by room
- Message store abstraction with in-memory fallback and optional MongoDB support
- Client-side room history hydration before live socket updates
- Server tests covering room history retrieval and persistence flow

# Changelog

All notable changes to this project will be documented in this file.

The format is based on Keep a Changelog and this project follows Semantic Versioning.

## [Unreleased]

### Added

- `smm-panel/`: an SMM reseller panel (Next.js 14, Prisma, BullMQ, NextAuth), including:
  - multi-provider routing with cost- and reliability-weighted selection, failover, order splitting and drip-feed
  - Stripe / PayPal / Coinbase Commerce deposits with idempotent webhooks, bonuses and invoices
  - a public REST API (`/api/v1`, OpenAPI) and an SMM-v2-compatible endpoint (`/api/v2`)
  - customer dashboard, admin panel, Docker setup and CI

## [0.1.0] - 2026-03-31

### Added

- Socket.io chat server with room join, leave, message, and typing events
- Typed React socket hook for room lifecycle and messaging
- Reusable chat room and online user components
- Server-side event tests for room behavior and broadcasts
- Repository docs describing commit, label, and versioning strategy


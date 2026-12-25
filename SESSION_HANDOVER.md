# KCLMC Platform: Comprehensive Session Handover & Architecture Guide

> **Last Updated**: December 2026 (Season 2026–2027)  
> **Repository Directory**: `/Users/rem/workspaces/build/kclmc-portal`  
> **Active Branch**: `chore/ci-lint-and-codebase-modularization`  
> **Test Status**: **349 / 349 passing** across 24 test files (`npm test`) | **98 / 98 security tests passing** (`npm run test:security`)  
> **Frontend Copy Audit**: **0 errors, 0 warnings** (`npm run check:frontend-copy`)  
> **Lint & Typecheck**: **0 errors** (`npm run lint` -> `./node_modules/.bin/tsc --noEmit && tsx scripts/check_frontend_copy.ts`)  
> **CI Gate**: GitHub Actions (`.github/workflows/ci.yml` — `tsc --noEmit`, `check:frontend-copy`, `npm test`, `build:worker` on Node 22)  
> **Edge Bundle**: Built and verified (`npm run build:worker` -> `.open-next/worker.js`)  
> **Cloudflare D1 Databases**: `kclmc-production` (`25583bc2-683b-49ac-a5c0-2419a66f651a`) + isolated preview DB `kclmc-preview` (provision via `npm run db:setup-d1`)  
> **Live Deployment**: [kclmc.org](https://kclmc.org) (with automatic Cloudflare Workers preview branches created per PR)

---

## 1. Executive Summary & Project Purpose

The **KCLMC Platform** is the official digital infrastructure for the **King's College London Mountaineering & Climbing Club (KCLMC)**, an accredited student society of King's College London Students' Union (KCLSU, Registered Charity No. 1136729).

### Core Features & Modules
1. **Digital Climbing Membership Pass (`/membership`)**:
   - Real-time pass issuance for active student climbers with QR code validation for partner climbing walls and trip leaders.
   - Matches against the official Cloudflare D1 `kclsu_roster` table across Social and Recreational tiers.
   - **Anti-Forgery & Blank Card Protection**: Card template rendered with CSS `background-image` and touch-callout suppression (`-webkit-touch-callout: none`, `pointer-events: none`) to prevent blank template extraction on mobile long-press.
   - **Cross-Platform Save**: Native Web Share API (`navigator.share`) with Canvas Blob fallback for seamless saving to Apple Photos / Android Gallery.
2. **Digital Merch Collection Pass (`/pass/[orderCode]`)**:
   - Renders a real scannable QR code (`QRCodeSVG` from `qrcode.react`) encoding the order code, backed by D1 `merch_orders`.
3. **Compulsory Safety Gate & Emergency Directory (`/safety`)**:
   - Hard gating of digital passes behind compulsory BMC Climbing Risk Statement acknowledgment.
   - Collects member phone number and emergency contact (name, phone, relationship) before pass activation.
   - UK GDPR-compliant emergency directory in the admin portal for trip leaders and safety officers.
4. **British Mountaineering Council (BMC) Insurance System (`/admin/bmc`, `/api/admin/bmc-insurance`)**:
   - Automated BMC recreational member civil liability insurance declaration workflow backed by D1 `bmc_dispatches` (`d1/migrations/0002_cms_bmc_and_orders_schema.sql`).
   - Prevents duplicate declarations and issues verification badges on digital passes.
5. **Leak-Proof WhatsApp Community Gateway (`/api/whatsapp/join`)**:
   - Server-side gateway protecting society WhatsApp group links from public search indexing and web scrapers.
   - Restricts community invite access strictly to verified, authenticated members with paid passes.
6. **Where We Climb (`/guides`)**:
   - Comprehensive guide directory for London indoor climbing centres (Mile End, Castle, Parthian, VauxWall, Bermondsey Wall, HarroWall) backed by D1 CMS (`/api/content`).
7. **Apparel Drops & Stash (`/drops/kclmc`, `/drops/lube`)**:
   - Group-buy merchandise pre-order system with live MOQ tracking, feature-module guards (`gearMerch`, `dropsLube`), D1 persistence (`merch_orders`), and QR order collection (`pending`, `paid`, `fulfilled`, `collected`, `cancelled`, `refunded`).
8. **Bio Links Directory (`/links`)**:
   - Mobile-first Linktree alternative in KCLMC Green & Gold (`#041F1E`, `#052322`, `#FFBD59`), backed by D1 `portal_links` (`/api/links`) and managed via `/admin/content`.
9. **Associate Member System (`ASSOC-26XX`)**:
   - Dedicated custom ID generator and membership linking toggle for non-King's climbers (alumni, UoL, staff, guests).
10. **Committee Administration Portal (`/admin`)**:
    - **Payment Reconciliation (`/admin/reconcile`)**: CSV reconciliation engine matching KCLSU payment reports against D1 `kclsu_roster` and `merch_orders` using chunked `db.batch()` writes, quote-aware CSV parsing (`lib/csv.ts`), and the Survivor Rule.
    - **Pass Scanner (`/admin/scan`)**: Live camera QR scanning via the browser `BarcodeDetector` API (with manual entry fallback) for committee membership check-ins and merch collection.
    - **Content Manager (`/admin/content`)**: Manage trips, guides, merchandise drops, and bio links directly via Cloudflare D1 (`/api/content`, `/api/links`).
    - **Manufacturer Export (`/admin/export`)**: Sizing matrix generator for garment printers and CRLF/delimiter-escaped vCard generation (`KCLMC 26/27`).
    - **Machine Learning Forecasts (`/admin/ml`)**: Demand elasticity and sizing optimization dashboards gated to SuperAdmin (`role >= 2`).

---

## 2. Technology Stack & Edge Architecture

```mermaid
graph TD
    Client[Browser / iOS / Android Client] --> Edge[Cloudflare Workers / OpenNext Edge]
    Edge --> MW[Edge Middleware middleware.ts]
    MW --> SSR[Next.js 16.3.5 Server Runtime]
    SSR --> Guards[Request Guards lib/security/request-guards.ts]
    SSR --> AuthSession[AuthSession & Better Auth lib/auth/session.ts]
    SSR --> RosterService[MemberRosterService Seam lib/roster/service.ts]
    RosterService --> D1Adapter[D1RosterAdapter lib/roster/d1-adapter.ts]
    RosterService -.read-only/fallback.-> PgAdapter[PostgresRosterAdapter lib/roster/postgres-adapter.ts]
    AuthSession --> D1[(Cloudflare D1 SQLite)]
    D1Adapter --> D1
    SSR --> CMS[D1 CMS / Links / Orders / Telemetry / BMC APIs]
    CMS --> D1
    SSR --> Cookies[httpOnly, Secure, SameSite=Lax Cookies]
    Client -.-> Scanner[Pass Scanner BarcodeDetector + /api/verify/:membershipId]
    Client -.-> PassQR[Order Pass QRCodeSVG /pass/:orderCode]
    Client -.-> WAGateway[WhatsApp Gateway /api/whatsapp/join]
```

- **Framework**: Next.js 16.3.5 (App Router, webpack bundler).
- **Edge Deployment**: Cloudflare Workers via OpenNext (`@opennextjs/cloudflare` v1.20.6, `workerd` compatibility date `2026-06-12`), configured in [`wrangler.jsonc`](wrangler.jsonc).
- **Database & Auth**: Cloudflare D1 (`kclmc-production` / isolated `kclmc-preview`, SQLite schema in [`d1/schema.sql`](d1/schema.sql) + migrations in `d1/migrations/`) + Better Auth (`kysely-d1`) + PBKDF2 JIT password bumping (`lib/security/password-hasher.ts`) + RFC 6238 TOTP 2FA (`lib/security/two-factor.ts`).
- **Legacy Fallback**: Supabase environment variables are optional and strictly read-only fallback for historical data reads and backups (`sample.env`).
- **Styling**: Tailwind CSS 3.4.19, custom topo pattern textures, brand typography (Barlow Condensed, Inter, Space Mono).

---

## 3. Key Architectural Implementations & Post-Audit Hardening

### A. Authentication, Secrets Hygiene & Stateful D1 2FA (`PR 1`)
1. **No Hardcoded Fallback Secrets (`lib/security/env-guard.ts`, `lib/auth/better-auth.ts`)**: Removed fallback signing secrets; production requires `BETTER_AUTH_SECRET` to be explicitly provisioned.
2. **D1-Persisted Cross-Isolate 2FA Challenges (`d1/migrations/0001_two_factor_challenges.sql`, `lib/security/two-factor.ts`)**:
   - Mandatory Committee 2FA (`role >= 1`, `ENFORCE_MANDATORY_2FA=true`) persists challenge state (`attempts_left`, `expires_at`, `consumed_at`) in D1 table `two_factor_challenges`, eliminating stateless replay and unpersisted brute-force hazards across Worker isolates.
   - Active Login Gate endpoints: `/api/auth/setup-2fa`, `/api/auth/verify-2fa`, `/api/admin/reset-2fa` (legacy `/api/auth/verify-otp` alias is retired).
3. **Preview D1 Isolation (`wrangler.jsonc`, `scripts/setup_cloudflare_d1.ts`)**:
   - Preview builds bind to an isolated `kclmc-preview` D1 database rather than `kclmc-production`. Run `npm run db:setup-d1` to provision and apply schema/migrations.
4. **Password Reset & Cookie Alignment (`lib/security/cookies.ts`, `app/api/auth/reset-password/route.ts`)**:
   - Session cookies use `httpOnly: true, secure: true, sameSite: 'lax'`.
   - Zero global `process.env` mutation loops inside `getCloudflareEnv()` (`lib/db/d1.ts`).

### B. Rate Limiting, Turnstile & API Security Hardening (`PR 2`)
1. **Sliding-Window Quota Limiter (`lib/security/rate-limiter.ts`)**: `consumeRequestQuota()` protects public and sensitive endpoints (including `/api/verify/[membershipId]` and `POST /api/auth/[...all]`) with HTTP `429` enforcement and optional D1 `rate_limits` backing.
2. **Server-Side Cloudflare Turnstile Verification (`verifyCaptchaTokenServer()`)**: Posts tokens to Cloudflare Turnstile `siteverify`; fails closed (`false`) in production when `TURNSTILE_SECRET_KEY` is unset. Synchronous `verifyCaptchaToken()` always returns `false` when `NODE_ENV === 'production'`.
3. **Centralized Request Guards (`lib/security/request-guards.ts`)**:
   - `getClientIp()` prioritizes `cf-connecting-ip` over `x-forwarded-for`.
   - `verifyCsrfOrigin()` validates `Sec-Fetch-Site` and `Origin` headers on mutating HTTP methods (`POST`, `PUT`, `PATCH`, `DELETE`).
4. **Output Escaping & Redirect Hardening**: HTML escaping in auth email templates (`lib/email/templates/auth-emails.ts`), protocol-relative/backslash redirect blocking in `sanitizeLinkUrl()`, and CRLF/NUL/delimiter escaping in `generateMembersVCard()`.

### C. Complete D1 Route & CMS Migration with Read-Only Fallback (`PR 3`)
1. **D1 Schema Migration (`d1/migrations/0002_cms_bmc_and_orders_schema.sql`)**: Covers CMS content, BMC dispatches, and merch order persistence in D1.
2. **Full D1 Route Coverage**: Migrated `/api/content`, `/api/links`, `/api/orders`, `/api/reconcile`, `/api/telemetry`, `/api/health`, `/api/admin/bmc-insurance`, `/api/auth/signup`, `/api/auth/forgot-password`, `/api/auth/reset-password`, `/api/auth/logout`, and `/auth/callback`, plus CMS/store pages (`app/admin/content`, `app/admin/export`, `app/(kclmc)/drops/kclmc`, `app/(kclmc)/guides`, `app/(lube)/drops/lube`), keeping Supabase strictly as a read-only fallback when explicitly configured.
3. **QR Pass & Scanner Completion**:
   - `/pass/[orderCode]` renders a real `QRCodeSVG` code.
   - `/admin/scan` includes live camera scanning powered by `BarcodeDetector` with manual fallback.

### D. CI Gate, Modularized Roster Service & Clean Tooling (`PR 4`)
1. **GitHub Actions CI Gate (`.github/workflows/ci.yml`)**: Runs `npm ci`, `./node_modules/.bin/tsc --noEmit`, `npm run check:frontend-copy`, `npm test`, and `npm run build:worker` on Node 22 for every PR and push to `main`.
2. **Modularized `lib/roster/`**: Split the 1,450-line `lib/roster/service.ts` into:
   - `lib/roster/types.ts` (shared interfaces, `RosterStorageAdapter`, `mapDbRowToRecord`)
   - `lib/roster/postgres-adapter.ts` (`PostgresRosterAdapter`)
   - `lib/roster/in-memory-adapter.ts` (`InMemoryRosterAdapter`)
   - `lib/roster/service.ts` (`MemberRosterService`, `memberRoster` singleton, compatibility re-exports)
   - Updated `lib/roster/d1-adapter.ts` to import from `./types`, eliminating circular module imports.
3. **Lint & Copy Audit Hygiene**:
   - Replaced broken `next lint` with `./node_modules/.bin/tsc --noEmit && tsx scripts/check_frontend_copy.ts`, removed obsolete `.eslintrc.json`, and removed unused `playwright` from `devDependencies`.
   - Scoped `scripts/check_frontend_copy.ts` so active Login Gate TOTP 2FA copy and endpoints (`/api/auth/setup-2fa`, `/api/auth/verify-2fa`, `/api/admin/reset-2fa`) pass with **0 errors and 0 warnings**, while still flagging retired `/api/auth/verify-otp` and legacy Email OTP messaging.

---

## 4. Mandatory Verification Commands

```bash
# 1. Run complete test suite (24 test files / 349 tests)
npm test

# 2. Run dedicated security test suite (98 tests)
npm run test:security

# 3. Run frontend copy hygiene check (0 errors, 0 warnings)
npm run check:frontend-copy

# 4. Run TypeScript strict typecheck + copy audit lint gate (0 errors)
npm run lint

# 5. Build OpenNext Cloudflare Edge Worker bundle (.open-next/worker.js)
npm run build:worker

# 6. Provision / migrate isolated preview D1 database (kclmc-preview)
npm run db:setup-d1

# 7. Run database GDPR backup script (backs up D1 + optional Supabase to backups/)
npm run backup
```

---

*This document serves as the authoritative session handover for the KCLMC Platform.*

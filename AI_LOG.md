# AI Log - CIS 285 Final Project

## 2026-12-02 — Diagram the existing Spliit system

**Tool:** Claude Code

**Prompt (short version):** Diagram the existing Spliit system without changing any code. Create `design/final/architecture.puml` (a PlantUML component diagram covering the browser, Next.js pages/components, the tRPC routers, shared `src/lib/` logic, Prisma and PostgreSQL, grouped by layer with real file names) and `design/final/data-model.puml` (a class diagram of every Prisma model and enum, with fields, types and relationship multiplicities). Check that both are valid PlantUML, and start this AI log.

**Summary:** I wrote a layered component diagram based on the actual imports in the code. It shows the path Browser → `src/app` pages/components → `trpc/client.tsx` → `/api/trpc` route → `src/trpc/routers/*` → `src/lib/api.ts` (plus `balances.ts`, `totals.ts`, `schemas.ts`) → `lib/prisma.ts` → PostgreSQL. It also shows the side paths that skip tRPC: server actions, the CSV/JSON export routes, cron, health checks, S3 and OpenAI. I also wrote a class diagram of all 8 models and 3 enums in `prisma/schema.prisma`, with multiplicities, cascade rules, and dotted lines for the id columns that have no foreign key. A script confirmed the PlantUML structure is consistent. A real render wasn't possible because Java isn't installed in the Codespace.

## 2026-12-02 — Simplify the architecture diagram

**Tool:** Claude Code

**Prompt (short version):** The architecture diagram is accurate but too cluttered to read. Rewrite `design/final/architecture.puml` as a cleaner top-to-bottom layered diagram: Browser → Next.js pages/components → tRPC API → `src/lib/` → Prisma Client → PostgreSQL, with S3 and OpenAI in a small box to the side. Show 4–6 grouped components per layer and about 15 or fewer labeled arrows, and keep the "add an expense" path visible. Don't touch `data-model.puml` or any app code, and don't commit. Log the revision.

**Summary:** I rewrote the diagram with 24 elements (down from about 60) and exactly 15 labeled arrows. Related files are grouped into one box each, for example "groups/expenses router: list, get, create, update, delete". Bold blue arrows trace the add-expense path: the expense form → `trpc.groups.expenses.create` → `/api/trpc` route → `_app.ts`/`init.ts` → expenses router → `lib/api.ts` `createExpense()` → Prisma Client → PostgreSQL. Dotted arrows mark the calls that bypass tRPC (server actions to OpenAI, client-side totals), and a legend lists the side routes that were left out. A script confirmed the PlantUML structure, but the diagram still can't be rendered here because Java isn't installed.

## 2026-12-02 — Fix clipped text in architecture diagram
**Tool:** Claude Code. Fixed labels cut off at the right edge of `architecture.puml`: moved the legend to the bottom left, shortened and split its lines, and shortened the dotted "client-side" arrow label to "client-side\ncalcs".

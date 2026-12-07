# Zoltree SiteBooks — **ABSORB AND UPGRADE**

Multi-tenant Construction Project Management, Labour Management, Daily Attendance, Wage Settlement, Project Accounting, Invoicing & Telegram Automation SaaS.

## Documentation (`docs/`)
- [Product Requirements](docs/PRODUCT_REQUIREMENTS.md)
- [System Architecture](docs/SYSTEM_ARCHITECTURE.md)
- [Database Design](docs/DATABASE_DESIGN.md)
- [Financial Rules & Accounting Invariants](docs/FINANCIAL_RULES.md)
- [API Specification](docs/API_SPECIFICATION.md)
- [UI/UX Design](docs/UI_UX_DESIGN.md)
- [Telegram Workflows](docs/TELEGRAM_WORKFLOWS.md)
- [Security Model](docs/SECURITY_MODEL.md)
- [Test Plan](docs/TEST_PLAN.md)
- [Implementation Plan](docs/IMPLEMENTATION_PLAN.md)
- [Deployment Guide](docs/DEPLOYMENT_GUIDE.md)

## Official Zoltree Logo
Place the supplied official Zoltree logo file at `frontend/public/brand/zoltree-logo.png` (or `.svg`).

## Quickstart (Docker Compose)
```bash
cp .env.example .env
docker compose up -d --build
docker compose exec app npx prisma migrate dev --name init
docker compose exec app npm run prisma:seed
```

## Local Development & Verification
```bash
npm install --workspaces --include-workspace-root
npm run build:shared
npm --workspace=backend run prisma:generate
npm run typecheck
npm run build
npm run test
```
To run the full PostgreSQL & HTTP integration test suite:
```bash
RUN_DB_TESTS=true DATABASE_URL=postgresql://... npm --workspace=backend run test
```

# Local Development Guide

## Option A: Hybrid Local (Docker Infra + Host Node.js)

1. Copy environment template and configure a local secret:

```bash
cp .env.example .env
```

2. Start PostgreSQL + PostGIS and Redis:

```bash
npm run docker:up
```

3. Generate Prisma client and apply migrations:

```bash
npm run db:generate
npm run db:migrate:dev
```

4. Start the API in watch mode:

```bash
npm run dev
```

## Option B: Full Containerized Stack

Start PostgreSQL, Redis, the containerized dev API (`api`), and Redis Commander (`http://localhost:8081`):

```bash
npm run docker:up:full
```

Stop all containers:

```bash
npm run docker:down
```


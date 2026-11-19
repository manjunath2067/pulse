# apps/web (Phase 4)
Next.js (App Router, TypeScript, Tailwind, shadcn/ui) frontend goes here. It talks only to the API in apps/api:
POST /api/imports (upload zip) -> GET /api/imports/{id} (poll) -> GET /api/report?start=&end= (metrics + insights JSON).
The report JSON already contains chart-ready `series` arrays (nightly sleep stages, daily recovery/steps).

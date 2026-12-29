# Savia Studio engine

> Migration note (2026-09-29): numbered historical migration references below are obsolete. Fresh installations use `0001_initial.sql` and optional `0002_bootstrap.sql`; see `docs/guides/database-initial-baseline.md`.

Motor low-code embebido en Savia (antes "CRM dinámico"). La interfaz vive en
`/#/studio` del admin (`/#/crm` sigue como alias heredado); la API
autenticada expone el runtime por tenant a través de Savia (`/v1/studio/:tenantId`;
`/v1/dynamic-crm/:tenantId` se conserva como alias heredado).

El motor está repartido en tres piezas:

- **UI React** (este directorio, `apps/admin/src/features/studio-engine`):
  diseñador, formularios y registros.
- **Servidor Hono** (`packages/studio-server`, `createStudioApp`): lo consume
  el API.
- **Metadata, validación y utilidades** (`packages/studio-shared`): compartido
  por el admin y el API.

## Desarrollo local

Desde la raíz del monorepo:

```sh
bun run dev
```

Eso levanta el admin en `http://127.0.0.1:5173` con Studio en `/#/studio`. No
hace falta un servidor aparte: `bun run dev` aplica la migración
`0022_dynamic_crm.sql` en el D1 de Savia.

Para credenciales de integraciones externas, configura `CRM_INTEGRATION_KEY`
(al menos 32 caracteres) en `apps/api/.dev.vars`. El nombre de la variable
se conserva a propósito (secretos de despliegue existentes).

## Verificación

```sh
bun run --cwd apps/admin test
bun run --cwd packages/studio-server test
bun run --cwd packages/studio-shared test
bun run --cwd packages/studio-server typecheck
bun run --cwd packages/studio-shared typecheck
```

Las pruebas del motor usan D1/R2 efímeros de Wrangler contra
`createStudioApp()` en modo de prueba local (`POC_LOCAL=true` en
`packages/studio-server/wrangler.jsonc`). No levantan un frontend
independiente.

Contratos operativos del motor: [API.md](/packages/studio-server/API.md).
Integraciones OpenAPI: [INTEGRATIONS.md](/packages/studio-server/INTEGRATIONS.md).

# Target manifest (draft)

One engine serves many apps. Each app describes itself in `targets/<key>/target.json`
(schema: `targets/target.schema.json`) instead of the engine hardcoding `sand-bench`.

Registration today: `POST /api/v1/applications` + `POST /api/v1/environments`, results via
`scripts/post-build-results.sh` with `APPLICATION_KEY`. The manifest will drive those calls.

## Engine changes
Done:
- Loader (`apps/api/src/targets.ts`): at boot, validates `targets/*/target.json` and upserts the application and one environment per entry (`<app>-<env>`). `TARGETS_DIR` overrides the folder. Suites are not loaded yet.
- Registration updates the manifest-owned `application_key` without replacing existing environment configuration such as `vars`, `secret_env`, or deployment settings. It still updates the base URL and environment type from the manifest. Configuration already lost before this fix must be restored from a trusted source; the manifest's global services are not assumed to apply to every environment.
- To exercise the registration regression against PostgreSQL, set `TEST_TARGETS_DATABASE_URL` and run `npx tsx --test tests/targets.test.ts`. The database account must be able to create temporary tables and types; the test closes its session without modifying persistent tables. Without this variable, the database regression is skipped.
- Default app key is now `DEFAULT_APPLICATION_KEY` (env, default `sand-bench`) in `build-status.ts`, `schedule/service.ts`, `import-sit-catalog.ts`; the scheduler options take an app key. `post-build-results.sh` warns when `APPLICATION_KEY` is unset.

- Registered manifests: `targets/sand-bench`, `targets/gavriq-sfs-enterprise` (environments `local` and `integration`, keys `gavriq-sfs-enterprise-local` and `gavriq-sfs-enterprise-integration`; the seed adds their variables and secret references). The engine itself is registered by the seed only.

Still to do:
1. Load suites/catalog from the manifest.
2. Remove the remaining literals: `'sand-bench'` literals `seed*.ts`, `schema.sql` seed row, `ops.ts` (`sandbench` tag, `seed-sandbench` route), dashboard `app.js` (`sand-bench`) and the `sandbench_types` metadata name.
3. Replace filename-prefix taxonomy (`sit/lib/catalog.mjs`, `routes/sit-catalog.ts`) with `suites.taxonomy: manifest`.
4. N-target sync script (replace `sync-sandbench-sit.mjs`).
5. App-scoped RBAC and an app selector in the dashboard.

Credentials are referenced by env var name only.

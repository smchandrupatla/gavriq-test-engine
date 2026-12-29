/**
 * S-H2 (GSFSE-1761, EP-49 GSFSE-1732): the SFS contract baseline is read out of the SFS sources, never typed in, and the
 * drift check names every operation, persona or screen that moved since the committed baseline.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseOperations, parseRoutes, parseHandlerActions, parseDevTenant, parsePersonas, parseScreens,
  buildBaseline, diffBaseline, registrationGaps, type Decide,
} from '../scripts/sfs-contract-baseline.mts';

const OPENAPI = JSON.stringify({
  paths: {
    '/health': { get: { operationId: 'getHealth', security: [], responses: { 200: {} } } },
    '/v1/alerts': { get: { operationId: 'listAlerts', responses: { 200: {} } } },
    '/v1/alerts/{id}': { get: { operationId: 'getAlert', responses: { 200: {} } }, parameters: [] },
    '/v1/alerts/{id}/escalate': { post: { operationId: 'escalateAlert', responses: { 201: {} } } },
    '/v1/intake/messages': { post: { operationId: 'submitIntakeMessage', security: [{ userDpop: [] }, { intakeKey: [] }], responses: { 200: {} } } },
    '/v1/audit/events/{id}': { get: { operationId: 'getAuditEvent', responses: { 200: {} } } },
    '/v1/tenants/{id}': { get: { operationId: 'getTenant', responses: { 200: {} } } },
    '/v1/event-subscriptions': { get: { operationId: 'listEventSubscriptions', 'x-gavriq-action': 'event.subscription.list', responses: { 200: {} } } },
  },
});

const GO = `
func (s *Server) routes(mux *http.ServeMux) {
	s.handle("GET /v1/alerts", s.handleListAlerts)
	s.handle("GET /v1/alerts/{id}", s.handleGetAlert)
	mux.HandleFunc("POST /v1/alerts/{id}/escalate", s.handleEscalateAlert)
	s.handle("GET /v1/audit/events/{id}", s.handleGetAuditEvent)
	s.handle("GET /v1/tenants/{id}", s.handleGetTenant)
	for _, pattern := range events.AdminRoutes {
		s.handle(pattern, s.audited(admin))
	}
}

func (s *Server) handleGetAuditEvent(w http.ResponseWriter, r *http.Request) {
	if !s.authorizeRecord(w, r, p, "audit.event.read") {
		return
	}
}

func (s *Server) handleGetTenant(w http.ResponseWriter, r *http.Request) {
	targetID := r.PathValue("id")
	if !s.authorize(w, r, p, "tenant.registry.read", targetID, "") {
		return
	}
}

func (s *Server) handleListAlerts(w http.ResponseWriter, r *http.Request) {
	p, ok := s.authenticate(w, r)
	if !s.authorize(w, r, p, "alert.read", "", "") {
		return
	}
}

func (s *Server) handleGetAlert(w http.ResponseWriter, r *http.Request) {
	if !s.authorize(w, r, p, "alert.read", "", "") {
	}
}

func (s *Server) handleEscalateAlert(w http.ResponseWriter, r *http.Request) {
	if !s.authorize(w, r, p, "alert.escalate", "", "") {
	}
}
`;

const PERSONAS = `
const devTenant = "northbridge-uk"

var devPersonas = []devPersona{
	{
		username: "admin",
		label:    "Admin (maker)",
		password: "password", // dev-only synthetic
		roles:    []string{"platform_operator", "tenant_admin"},
	},
	{
		username: "analyst",
		label:    "Analyst",
		password: "password", // dev-only synthetic
		roles:    []string{"l1_analyst"},
	},
}
`;

const REGISTRY = `export const SCREENS = [
  { n: 1, file: 's01-sign-in.html', title: "Sign in", family: 'gates', pattern: 'P6', source: 'gate', status: 'rejigged' },
  { n: 6, file: 's06-alert-triage.html', title: "Alert triage", family: 'work', pattern: 'P1' },
];
const NATIVE = {
  6: {
    title: 'Alerts',
    initialRequests: ['GET /v1/alerts'],
  },
  29: { preview: true, title: 'Queues and routing', initialRequests: [] },
};`;

// Stands in for SFS's evaluator (the Go program the script runs): grants by role, and the cross-tenant forbid answering
// 404 not-found unless the persona is a platform operator (services/authz authz.go, cedar.go forbid:cross-tenant).
const GRANTS: Record<string, string[]> = {
  'alert.read': ['l1_analyst', 'investigator', 'auditor'], 'alert.escalate': ['l1_analyst'],
  'audit.event.read': ['platform_operator'], 'tenant.registry.read': ['platform_operator', 'l1_analyst'], 'event.subscription.list': ['tenant_admin'],
};
const asked: Array<{ tenant: string; checks: unknown }> = [];
const decide: Decide = (tenant, personas, checks) => {
  asked.push({ tenant, checks });
  return checks.map((c) => personas.map((p) => {
    if (!p.roles.some((r) => (GRANTS[c.action] || []).includes(r))) return { allowed: false, status: 403, slug: 'forbidden' };
    if (c.other_tenant && !p.roles.includes('platform_operator')) return { allowed: false, status: 404, slug: 'not-found' };
    return { allowed: true, status: 0, slug: '' };
  }));
};
const SRC = { openapi: OPENAPI, goSources: [GO], personas: PERSONAS, registry: REGISTRY, source: { ref: 'origin/main', commit: 'abc' }, decide };

describe('S-H2 SFS contract baseline parsers (GSFSE-1761)', () => {
  it('reads every operation with its method, path and whether it is public', () => {
    const ops = parseOperations(OPENAPI);
    assert.deepEqual(ops.map((o) => `${o.method} ${o.path} ${o.operationId} ${o.security}`), [
      'GET /health getHealth public',
      'GET /v1/alerts listAlerts user',
      'GET /v1/alerts/{id} getAlert user',
      'POST /v1/alerts/{id}/escalate escalateAlert user',
      'POST /v1/intake/messages submitIntakeMessage intake',
      'GET /v1/audit/events/{id} getAuditEvent user',
      'GET /v1/tenants/{id} getTenant user',
      'GET /v1/event-subscriptions listEventSubscriptions user',
    ]);
    assert.equal(ops.find((o) => o.operationId === 'listEventSubscriptions')!.declaredAction, 'event.subscription.list');
  });

  it('maps a route to its handler and the handler to the action it authorizes', () => {
    const routes = parseRoutes(GO);
    assert.equal(routes.get('GET /v1/alerts/{id}'), 'handleGetAlert');
    assert.equal(routes.get('POST /v1/alerts/{id}/escalate'), 'handleEscalateAlert');
    const actions = parseHandlerActions(GO);
    assert.deepEqual(actions.get('handleListAlerts'), { action: 'alert.read', authorize: 'plain', resourceTenant: 'none' });
    assert.equal(actions.get('handleEscalateAlert')!.action, 'alert.escalate');
    assert.deepEqual(actions.get('handleGetAuditEvent'), { action: 'audit.event.read', authorize: 'record', resourceTenant: 'none' });
    assert.deepEqual(actions.get('handleGetTenant'), { action: 'tenant.registry.read', authorize: 'plain', resourceTenant: 'path' });
  });

  it('reads the dev personas, their roles and their tenant', () => {
    assert.equal(parseDevTenant(PERSONAS), 'northbridge-uk');
    assert.deepEqual(parsePersonas(PERSONAS), [
      { username: 'admin', roles: ['platform_operator', 'tenant_admin'] },
      { username: 'analyst', roles: ['l1_analyst'] },
    ]);
  });

  it('reads the screen registry with which pages are native and which are design previews', () => {
    assert.deepEqual(parseScreens(REGISTRY), [
      { n: 1, file: 's01-sign-in.html', title: 'Sign in', family: 'gates', pattern: 'P6', native: false, preview: false }, // extra fields ignored
      { n: 6, file: 's06-alert-triage.html', title: 'Alert triage', family: 'work', pattern: 'P1', native: true, preview: false },
    ]);
  });

  it('asks the policy about every protected operation, in the personas\' tenant, with the path tenant as another tenant', () => {
    asked.length = 0;
    const b = buildBaseline(SRC);
    assert.equal(asked.length, 1);
    assert.equal(asked[0]!.tenant, 'northbridge-uk');
    const get = b.operations.find((o) => o.operationId === 'getAlert')!;
    assert.equal(get.action, 'alert.read');
    assert.deepEqual(get.allowedPersonas, ['analyst']);
    assert.deepEqual(get.personaStatus, { admin: 403, analyst: 404 });
    assert.deepEqual(b.operations.find((o) => o.operationId === 'listAlerts')!.personaStatus, { admin: 403, analyst: 200 });
    const health = b.operations.find((o) => o.operationId === 'getHealth')!;
    assert.equal(health.action, null);
    assert.deepEqual(health.personaStatus, {});
  });

  it('expects 404 for a refused record read, because authorizeRecord hides the refusal', () => {
    const o = buildBaseline(SRC).operations.find((x) => x.operationId === 'getAuditEvent')!;
    assert.equal(o.authorize, 'record');
    assert.deepEqual(o.allowedPersonas, ['admin']);
    assert.deepEqual(o.personaStatus, { admin: 404, analyst: 404 });
  });

  it('expects the cross-tenant answer for a persona whose roles hold the action but who is no platform operator', () => {
    const o = buildBaseline(SRC).operations.find((x) => x.operationId === 'getTenant')!;
    assert.equal(o.resourceTenant, 'path');
    assert.deepEqual(o.allowedPersonas, ['admin']);
    assert.deepEqual(o.personaStatus, { admin: 404, analyst: 404 });
  });

  it('asks about a record sub-resource with its entity\'s record path, so the oracle adds the entity\'s read actions', () => {
    const openapi = JSON.stringify({ paths: {
      '/v1/tenants/{id}/history': { get: { operationId: 'listTenantHistory', 'x-gavriq-action': 'record.history.read', responses: { 200: {} } } },
      '/v1/rules/{id}/versions/{version}': { get: { operationId: 'getRuleVersion', 'x-gavriq-action': 'record.version.read', responses: { 200: {} } } },
      '/v1/event-subscriptions': { get: { operationId: 'listEventSubscriptions', 'x-gavriq-action': 'event.subscription.list', responses: { 200: {} } } },
    } });
    asked.length = 0;
    buildBaseline({ ...SRC, openapi });
    assert.deepEqual(asked[0]!.checks, [
      { action: 'record.history.read', other_tenant: false, record_base: '/v1/tenants' },
      { action: 'record.version.read', other_tenant: false, record_base: '/v1/rules' },
      { action: 'event.subscription.list', other_tenant: false },
    ]);
  });

  it('takes the contract\'s x-gavriq-action when no handler names one (event admin routes)', () => {
    const o = buildBaseline(SRC).operations.find((x) => x.operationId === 'listEventSubscriptions')!;
    assert.equal(o.action, 'event.subscription.list');
    assert.deepEqual(o.personaStatus, { admin: 200, analyst: 403 });
  });
});

describe('S-H2 drift check (GSFSE-1761)', () => {
  const base = () => buildBaseline(SRC);

  it('reports nothing when the sources did not move, whatever commit they were read from', () => {
    const a = base();
    const b = { ...base(), source: { ref: 'origin/main', commit: 'def' } };
    assert.deepEqual(diffBaseline(a, b), []);
  });

  it('names an added operation, a removed one, a changed grant and a new screen', () => {
    const a = base();
    const b = base();
    b.operations = b.operations.filter((o) => o.operationId !== 'getHealth');
    b.operations.push({ ...b.operations[0]!, operationId: 'listCases', path: '/v1/cases' });
    b.operations.find((o) => o.operationId === 'getAlert')!.allowedPersonas = ['admin', 'analyst'];
    b.screens.push({ n: 7, file: 's07-alert-detail.html', title: 'Alert', family: 'work', pattern: 'P2', native: true, preview: false });
    assert.deepEqual(diffBaseline(a, b), [
      'operation added: GET /v1/cases listCases',
      'operation removed: GET /health getHealth',
      'operation changed: getAlert (allowedPersonas)',
      'screen added: s07-alert-detail.html',
    ]);
  });

  it('names catalogue cases the engine does not hold and engine cases the catalogue no longer has', () => {
    const gaps = registrationGaps(['SFS-API-GETHEALTH', 'SFS-API-LISTALERTS'], [
      { key: 'SFS-API-GETHEALTH', lifecycle: 'active' },
      { key: 'SFS-API-OLD', lifecycle: 'active' },
      { key: 'SFS-API-GONE', lifecycle: 'archived' },
    ]);
    assert.deepEqual(gaps, ['not registered: SFS-API-LISTALERTS', 'registered but not in the catalogue: SFS-API-OLD']);
  });
});

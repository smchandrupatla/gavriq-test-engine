/**
 * S-H2 (GSFSE-1761, EP-49 GSFSE-1732): the SFS contract baseline is read out of the SFS sources, never typed in, and the
 * drift check names every operation, persona or screen that moved since the committed baseline.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseOperations, parseRoutes, parseHandlerActions, parseActionRoles, parsePersonas, parseScreens,
  buildBaseline, diffBaseline, registrationGaps,
} from '../scripts/sfs-contract-baseline.mts';

const OPENAPI = JSON.stringify({
  paths: {
    '/health': { get: { operationId: 'getHealth', security: [], responses: { 200: {} } } },
    '/v1/alerts': { get: { operationId: 'listAlerts', responses: { 200: {} } } },
    '/v1/alerts/{id}': { get: { operationId: 'getAlert', responses: { 200: {} } }, parameters: [] },
    '/v1/alerts/{id}/escalate': { post: { operationId: 'escalateAlert', responses: { 201: {} } } },
    '/v1/intake/messages': { post: { operationId: 'submitIntakeMessage', security: [{ userDpop: [] }, { intakeKey: [] }], responses: { 200: {} } } },
  },
});

const GO = `
func (s *Server) routes(mux *http.ServeMux) {
	s.handle("GET /v1/alerts", s.handleListAlerts)
	s.handle("GET /v1/alerts/{id}", s.handleGetAlert)
	mux.HandleFunc("POST /v1/alerts/{id}/escalate", s.handleEscalateAlert)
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

const AUTHZ = `
		"alert.read": {
			Name: "alert.read", Product: "platform", Group: "cases", Entity: "Alert", Kind: "read", Tier: "T1",
			Roles:      []string{"l1_analyst", "investigator", "auditor"},
		},
		"alert.escalate": {
			Name: "alert.escalate", Product: "platform",
			Roles:      []string{"l1_analyst"},
		},
`;

const PERSONAS = `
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
  { n: 1, file: 's01-sign-in.html', title: "Sign in", family: 'gates', pattern: 'P6' },
  { n: 6, file: 's06-alert-triage.html', title: "Alert triage", family: 'work', pattern: 'P1' },
];
const NATIVE = {
  6: {
    title: 'Alerts',
    initialRequests: ['GET /v1/alerts'],
  },
  29: { preview: true, title: 'Queues and routing', initialRequests: [] },
};`;

describe('S-H2 SFS contract baseline parsers (GSFSE-1761)', () => {
  it('reads every operation with its method, path and whether it is public', () => {
    const ops = parseOperations(OPENAPI);
    assert.deepEqual(ops.map((o) => `${o.method} ${o.path} ${o.operationId} ${o.security}`), [
      'GET /health getHealth public',
      'GET /v1/alerts listAlerts user',
      'GET /v1/alerts/{id} getAlert user',
      'POST /v1/alerts/{id}/escalate escalateAlert user',
      'POST /v1/intake/messages submitIntakeMessage intake',
    ]);
  });

  it('maps a route to its handler and the handler to the action it authorizes', () => {
    const routes = parseRoutes(GO);
    assert.equal(routes.get('GET /v1/alerts/{id}'), 'handleGetAlert');
    assert.equal(routes.get('POST /v1/alerts/{id}/escalate'), 'handleEscalateAlert');
    const actions = parseHandlerActions(GO);
    assert.equal(actions.get('handleListAlerts'), 'alert.read');
    assert.equal(actions.get('handleEscalateAlert'), 'alert.escalate');
  });

  it('reads the roles each action is granted to and the roles of each dev persona', () => {
    assert.deepEqual(parseActionRoles(AUTHZ).get('alert.read'), ['l1_analyst', 'investigator', 'auditor']);
    assert.deepEqual(parsePersonas(PERSONAS), [
      { username: 'admin', roles: ['platform_operator', 'tenant_admin'] },
      { username: 'analyst', roles: ['l1_analyst'] },
    ]);
  });

  it('reads the screen registry with which pages are native and which are design previews', () => {
    assert.deepEqual(parseScreens(REGISTRY), [
      { n: 1, file: 's01-sign-in.html', title: 'Sign in', family: 'gates', pattern: 'P6', native: false, preview: false },
      { n: 6, file: 's06-alert-triage.html', title: 'Alert triage', family: 'work', pattern: 'P1', native: true, preview: false },
    ]);
  });

  it('decides per persona whether it may call each operation from the action roles', () => {
    const b = buildBaseline({ openapi: OPENAPI, goSources: [GO], authz: AUTHZ, personas: PERSONAS, registry: REGISTRY, source: { ref: 'origin/main', commit: 'abc' } });
    const get = b.operations.find((o) => o.operationId === 'getAlert')!;
    assert.equal(get.action, 'alert.read');
    assert.deepEqual(get.allowedPersonas, ['analyst']);
    assert.equal(b.operations.find((o) => o.operationId === 'getHealth')!.action, null);
  });
});

describe('S-H2 drift check (GSFSE-1761)', () => {
  const base = () => buildBaseline({ openapi: OPENAPI, goSources: [GO], authz: AUTHZ, personas: PERSONAS, registry: REGISTRY, source: { ref: 'origin/main', commit: 'abc' } });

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

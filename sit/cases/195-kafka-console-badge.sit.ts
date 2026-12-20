/**
 * KAN-2461 (UC-connectionsKafka): the Redpanda Console status strip on Connections > Kafka, as an administrator sees it.
 * The badge depends on what the stack under test has configured, so the cases check what always holds: the web tier
 * serves the strip and its script, the screen shows a settled badge that agrees with the API's own answer, the link
 * is a new-tab, noopener link (or is disabled with the docker command when no console is configured), Refresh
 * re-checks, other technologies show no strip, and a signed-in user without admin:tenant is refused by the API.
 * The API shape and the anonymous refusal are 194. Selenium is optional on a stack: with none reachable the browser
 * cases skip and say why (the Test Engine counts that as skipped, not passed).
 *
 * The Test Engine catalogue lists cases by scanning for calls of test with a quoted name, so every name is literal.
 */
import { must } from "../lib/must.ts";
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { raw } from "../lib/pentest/http.ts";
import { adminToken, withThrowawayUsers } from "../lib/pentest/provision.ts";
import { attribute, exists, saveShot, sharedBrowser, text, visible, waitFor, waitVisible } from "../lib/selenium/flow.mjs";
import { screenFetch } from "../lib/screens.ts";

const PATH = "/api/v1/external-systems/kafka/console-status";
const LABELS: Record<string, string> = {
  connected: "Connected", broker_unreachable: "Broker unreachable", console_unreachable: "Console unreachable",
  broker_not_configured: "Not configured", console_not_configured: "Not configured", not_configured: "Not configured",
};
const browser = sharedBrowser();
after(() => browser.close());
const slow = (fn: () => unknown, message: string) => waitFor(fn, { timeout: 30000, message });

type Status = { state: string; consoleUrl: string | null };
async function apiStatus(): Promise<Status> {
  const res = await raw({ method: "GET", path: PATH, token: await adminToken() });
  assert.equal(res.status, 200, res.text);
  return (res.json as { data: Status }).data;
}

test("the web tier serves the status strip, hidden until the script shows it, and the script that drives it", async () => {
  const page = await screenFetch(`${ENV.webBase}/connections.html?tech=kafka`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<section[^>]*id="conn-kafka-console-card"[^>]*\bhidden\b/);
  for (const id of ["kc-badge", "kc-detail", "kc-link", "kc-refresh", "kc-command"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /<a[^>]*id="kc-link"[^>]*rel="noopener[^"]*"/);
  const script = await fetch(`${ENV.webBase}/js/kafka-console-badge.js`);
  assert.equal(script.status, 200);
  assert.match(await script.text(), /SbeKafkaConsoleBadge/);
});

test("a signed-in user without admin:tenant is refused by the status API, so the strip has nothing to show them", async () => {
  await withThrowawayUsers(1, `kcb${Date.now().toString(36)}`, async ([user]) => {
    const res = await raw({ method: "GET", path: PATH, token: must(user, "user").token });
    assert.equal(res.status, 403, res.text);
    assert.doesNotMatch(res.text, /consoleUrl|checkedAt/);
  });
});

test("an administrator on Connections > Kafka sees one settled badge that agrees with the API, and the link follows it", async (t: TestContext) => {
  if (!(await browser.available("kafka-console-badge"))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  await browser.open("/connections.html?tech=kafka");
  await waitVisible(sess, "#conn-kafka-console-card", { timeout: 30000 });
  const known = Object.values(LABELS);
  await slow(async () => known.includes(await text(sess, "#kc-badge")), "the badge to settle on a known label");
  const expected = await apiStatus();
  const label = await text(sess, "#kc-badge");
  assert.equal(label, LABELS[expected.state], `badge ${label} for state ${expected.state}`);
  assert.ok((await text(sess, "#kc-detail")).length > 0, "detail text is shown");
  if (expected.consoleUrl) {
    assert.equal(await attribute(sess, "#kc-link", "href"), expected.consoleUrl);
    assert.equal(await attribute(sess, "#kc-link", "target"), "_blank");
    assert.match((await attribute(sess, "#kc-link", "rel")) ?? "", /noopener/);
    assert.equal(await attribute(sess, "#kc-link", "aria-disabled"), null);
  } else {
    assert.equal(await attribute(sess, "#kc-link", "href"), null, "no console configured: nothing to follow");
    assert.equal(await attribute(sess, "#kc-link", "aria-disabled"), "true");
  }
  if (label === "Not configured") {
    assert.ok(await visible(sess, "#kc-command"), "the docker command is shown");
    assert.match(await text(sess, "#kc-command"), /^docker compose -f docker-compose\.yml -f compose\.kafka-console\.yml --profile kafka up -d$/);
  }
  const body = await text(sess, "#conn-kafka-console-card");
  assert.doesNotMatch(body, /password|secret|Error|\bat \S+\.js/i, "no credential or stack trace on the strip");
  await saveShot(sess, "195-kafka-console-badge");
});

test("Refresh re-checks and leaves a settled badge", async (t: TestContext) => {
  if (!(await browser.available("kafka-console-badge-refresh"))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  await browser.open("/connections.html?tech=kafka");
  await waitVisible(sess, "#kc-refresh", { timeout: 30000 });
  const known = Object.values(LABELS);
  await slow(async () => known.includes(await text(sess, "#kc-badge")), "the first check to settle");
  await sess.exec("document.getElementById('kc-refresh').click();");
  await slow(async () => known.includes(await text(sess, "#kc-badge")) && (await attribute(sess, "#kc-refresh", "disabled")) === null, "the second check to settle");
  assert.ok(known.includes(await text(sess, "#kc-badge")), "still settled after Refresh");
});

test("the MQ, FTP and API screens show no Redpanda strip", async (t: TestContext) => {
  if (!(await browser.available("kafka-console-badge-other-tech"))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  for (const tech of ["mq", "ftp", "api"]) {
    await browser.open(`/connections.html?tech=${tech}`);
    await slow(async () => (await exists(sess, "#conn-create")) && /connections?\./.test(await text(sess, "#conn-status")), `${tech} list to load`);
    assert.equal(await visible(sess, "#conn-kafka-console-card"), false, `${tech} has no strip`);
  }
});

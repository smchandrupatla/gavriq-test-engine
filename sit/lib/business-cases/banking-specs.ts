// Data for the Banking & Payments business-case SIT cases 200-209 (docs/business-cases/021, 022,
// 023, 025, 026, 027, 028, 029, 030, 031): the scheme each case's step 1 imports, the rules its
// steps 2-3 author, the seeded scenarios its step 4-6 prove, and the documented gaps its
// Capabilities table or workflow cannot yet honour.
//
// One module feeds two consumers, so the expectations are checked twice:
//  - sit/cases/200-209 post these exact schemes, conditions and Rule Canvas documents to the
//    deployed API (live, release-gate tier);
//  - tests/business-case-banking-specs.test.ts feeds the same data to the same API source modules
//    in-process (no database, no stack), so a seed written with the wrong expectation fails in
//    the fast tier first.
//
// Every synthetic value here is fictitious (the business cases' own rule: never real client data).
// Thresholds are the case author's illustrative numbers, not a regulatory claim.
//
// Only behaviour the live app really has is asserted as a pass. What a case's text promises that
// the product does not do today is a `gaps` entry, run as a node:test `todo` (marked needs-product):
// the assertion states the CORRECT behaviour, fails today, and must not be weakened to get green.

export type FieldSpec = { type: "string" | "number" | "integer"; format?: "decimal" | "date" };
export type Seed = { label: string; payload: Record<string, unknown>; fires: boolean };
export type RuleSpec = {
  key: string;
  name: string;
  step: string;
  category: "sanctions" | "fraud" | "aml";
  severity: "low" | "medium" | "high" | "critical";
  description: string;
  condition: Record<string, unknown>;
  /** True when every leaf is one of the four legacy leaves, so Rule Canvas can compile and simulate it live. */
  canvas: boolean;
  seeds: Seed[];
};
export type GapSpec = {
  key: string;
  step: string;
  title: string;
  /** The improvement spec (or code line) that already tracks this gap. */
  ref: string;
  /** Why this is a product gap, not a test gap; shown as the node:test todo text. */
  todo: string;
};
export type FeederPlanSpec = {
  messageCount: number;
  windowStart: string;
  windowEnd: string;
  spikes: Array<{ startMinute: number; endMinute: number; multiplier: number; label: string }>;
};
export type CaseSpec = {
  id: string;
  slug: string;
  title: string;
  /** The delivery channel the case's own step "compose and run the suite" names. */
  channel: "file" | "api" | "mq" | "kafka";
  fields: Record<string, FieldSpec>;
  required: string[];
  rules: RuleSpec[];
  /** Key of the composite rule the case's maker-checker checkpoint approves. */
  checkpoint: string;
  gaps: GapSpec[];
  feederPlan?: FeederPlanSpec;
  /** Overrides for a case whose workflow is not the standard seven steps (031 has six). */
  stepMap?: Partial<StepMap>;
};

/** Which workflow step (docs/business-cases/data/NNN-*.json `workflow[].n`) each journey test proves. */
export type StepMap = { schema: string; rules: string; dataset: string; run: string; review: string; evidence: string };
const STANDARD_STEPS: StepMap = { schema: "1", rules: "2-3", dataset: "4", run: "5", review: "6", evidence: "7" };


const SANCTIONED = ["IR", "KP", "SY", "CU"];
const dec: FieldSpec = { type: "number", format: "decimal" };
const str: FieldSpec = { type: "string" };

// ---- shared gap descriptions, one per root cause, reused per case ------------------------------

const EVIDENCE_PACK_GAP = (step: string): GapSpec => ({
  key: "evidence-pack-results",
  step,
  title: "the suite evidence pack reports each case's real result and the suite's real scheme",
  ref: "IMP-CR198 (apps/api/src/modules/registerTestSuites.ts:63-69 hard-codes result \"stored\"; evidencePack.ts:27-28 defaults scheme/schemaHash to the placeholder sben.001.001.01)",
  todo: "needs-product: GET /api/v1/test-suites/:id/evidence labels every case \"stored\" and the scheme with the placeholder sben.001.001.01, so pack totals never reflect pass/fail (IMP-CR198). The case's Capabilities row already says \"do not rely on pack totals\". Do not weaken this assertion; fix the product.",
});

const FUZZY_NAME_GAP = (step: string, what: string): GapSpec => ({
  key: "fuzzy-name-match",
  step,
  title: `${what} can be matched approximately (transliteration, spelling variants), not only exactly`,
  ref: "IMP-BUC083 (apps/api/src/modules/ruleEngine/kinds.ts:16-17: fuzzy name match is a deliberately absent Wave 2 kind)",
  todo: "needs-product: Rule Bench has no fuzzy or phonetic name-match condition; the API refuses an unknown kind. An exact-equality leaf misses \"MOHAMMED\" vs \"MUHAMMAD\". Do not weaken this assertion; fix the product.",
});

const SEQUENCE_GAP = (step: string, what: string): GapSpec => ({
  key: "cross-message-sequence",
  step,
  title: `${what} is judged across a real sequence of messages by the live Validate path`,
  ref: "IMP-BUC068 / IMP-BUC086 (apps/api/src/modules/ruleEngine/engine.ts:57 evaluateRuleOnSequence has no live caller; engine.ts:46-48 judges one message at a time)",
  todo: "needs-product: an aggregate (count/sum window) rule is accepted and stored, but POST /api/v1/rules/:id/validate evaluates each generated message alone, so a rule that needs several messages together reports 0 hits even when the batch holds the pattern. Do not weaken this assertion; fix the product.",
});

const DEVIATION_GAP = (step: string, what: string): GapSpec => ({
  key: "deviation-from-baseline",
  step,
  title: `${what} can be written as one rule, without the feed pre-computing the difference or ratio`,
  ref: "apps/api/src/modules/ruleEngine/kinds.ts:16-17 (deviation from a baseline is a deliberately absent Wave 2 kind; docs/rules/RULE-BENCH-WAVE2-BACKLOG.md named there does not exist in the tree)",
  todo: "needs-product: Rule Bench can compare a field with a constant or with another field (compare/otherPath) but cannot compute a difference, a ratio or a tolerance band, so the case's \"deviation ... threshold\" must be supplied pre-computed by the data feed. Do not weaken this assertion; fix the product.",
});

// ------------------------------------------------------------------------------------------------
// 021 Private banking enhanced due diligence
// ------------------------------------------------------------------------------------------------
const c021: CaseSpec = {
  id: "021",
  slug: "private-banking-wealth-kyc-onboarding",
  title: "Private banking enhanced due diligence onboarding rules",
  channel: "file",
  fields: {
    client_id: str, source_of_wealth: str, pep_status: str, net_worth_declared: dec,
    beneficial_owner: str, jurisdiction_of_residence: str, re_review_due_date: { type: "string", format: "date" },
  },
  required: ["client_id", "pep_status", "jurisdiction_of_residence"],
  checkpoint: "pep-high-risk-jurisdiction",
  rules: [
    {
      key: "pep-high-risk-jurisdiction", name: "EDD PEP in high-risk jurisdiction", step: "2", category: "aml", severity: "high",
      description: "A self-declared PEP resident in a high-risk jurisdiction must escalate to enhanced due diligence.",
      condition: { kind: "all", conditions: [
        { kind: "field_equals", field: "pep_status", value: "true" },
        { kind: "country_in", field: "jurisdiction_of_residence", values: ["IR", "KP", "MM", "SY"] },
      ] },
      canvas: true,
      seeds: [
        { label: "PEP resident in a high-risk jurisdiction escalates", payload: { client_id: "HNW-001", pep_status: "true", jurisdiction_of_residence: "IR" }, fires: true },
        { label: "PEP resident in a low-risk jurisdiction does not escalate on this rule alone", payload: { client_id: "HNW-002", pep_status: "true", jurisdiction_of_residence: "CH" }, fires: false },
        { label: "non-PEP resident in a high-risk jurisdiction does not escalate on this rule alone", payload: { client_id: "HNW-003", pep_status: "false", jurisdiction_of_residence: "IR" }, fires: false },
        { label: "clean profile stays silent", payload: { client_id: "HNW-004", pep_status: "false", jurisdiction_of_residence: "SG" }, fires: false },
        { label: "edge: a PEP declared as \"TRUE\" (not \"true\") is missed, because field_equals is exact and case-sensitive", payload: { client_id: "HNW-005", pep_status: "TRUE", jurisdiction_of_residence: "IR" }, fires: false },
      ],
    },
    {
      key: "net-worth-source-unverified", name: "EDD net worth with unverified source of wealth", step: "3", category: "aml", severity: "high",
      description: "Declared net worth at or above the EDD threshold with an unverified source of wealth escalates.",
      condition: { kind: "all", conditions: [
        { kind: "amount_gte", field: "net_worth_declared", value: 5000000 },
        { kind: "field_equals", field: "source_of_wealth", value: "UNVERIFIED" },
      ] },
      canvas: true,
      seeds: [
        { label: "boundary: exactly the threshold with unverified source escalates", payload: { client_id: "HNW-010", net_worth_declared: 5000000, source_of_wealth: "UNVERIFIED" }, fires: true },
        { label: "boundary: one cent under the threshold stays silent", payload: { client_id: "HNW-011", net_worth_declared: 4999999.99, source_of_wealth: "UNVERIFIED" }, fires: false },
        { label: "well above the threshold but source verified stays silent", payload: { client_id: "HNW-012", net_worth_declared: 12000000, source_of_wealth: "INHERITANCE" }, fires: false },
        { label: "far above the threshold with unverified source escalates", payload: { client_id: "HNW-013", net_worth_declared: 40000000, source_of_wealth: "UNVERIFIED" }, fires: true },
      ],
    },
  ],
  gaps: [
    {
      key: "relative-date-staleness", step: "3",
      title: "a re-review staleness check can compare re_review_due_date with today's date",
      ref: "apps/api/src/modules/ruleEngine/conditions.ts parseCompare (an ordering operator needs a literal number or date; there is no \"now\" reference)",
      todo: "needs-product: Rule Bench compares a date with a literal date only. \"re_review_due_date is in the past\" must be re-authored with a new literal every day, so periodic re-review staleness cannot be a standing rule. Do not weaken this assertion; fix the product.",
    },
    FUZZY_NAME_GAP("4", "an adverse-media name variant"),
    {
      key: "ownership-graph", step: "4",
      title: "a layered beneficial-ownership structure can be screened through its chain of owners",
      ref: "apps/api/src/modules/ruleEngine/kinds.ts:16-17 (ownership graph is a deliberately absent Wave 2 kind)",
      todo: "needs-product: a rule reads fields of one message; there is no ownership-graph condition, so a PEP hidden behind two holding companies is only caught if the feed flattens the chain into one field. Do not weaken this assertion; fix the product.",
    },
    {
      key: "re-review-cadence", step: "7",
      title: "the suite can be scheduled at the bank's real re-review interval (monthly, quarterly, annual)",
      ref: "apps/api/src/modules/scheduleStore.ts:16 (CADENCES = once, hourly, daily, weekly)",
      todo: "needs-product: Schedules accept only once, hourly, daily and weekly. A private bank re-reviews high-risk clients annually and others every 2-3 years; the nearest cadence is weekly, so the interval must be faked outside the product. Do not weaken this assertion; fix the product.",
    },
    EVIDENCE_PACK_GAP("7"),
  ],
};

// ------------------------------------------------------------------------------------------------
// 022 Trade finance documentary credit sanctions
// ------------------------------------------------------------------------------------------------
const c022: CaseSpec = {
  id: "022",
  slug: "trade-finance-documentary-credit-sanctions",
  title: "Trade finance documentary credit sanctions screening",
  channel: "mq",
  fields: {
    lc_number: str, vessel_name: str, goods_description: str, hs_code: str,
    port_of_loading: str, port_of_discharge: str, consignee_name: str, consignee_country: str,
  },
  required: ["lc_number", "hs_code", "consignee_name"],
  checkpoint: "denied-party-sanctioned-country",
  rules: [
    {
      key: "denied-party-sanctioned-country", name: "LC denied party in sanctioned country", step: "2", category: "sanctions", severity: "critical",
      description: "A consignee on the denied-party list located in a sanctioned country blocks the letter of credit.",
      condition: { kind: "all", conditions: [
        { kind: "country_in", field: "consignee_country", values: SANCTIONED },
        { kind: "field_equals", field: "consignee_name", value: "TEHRAN MARINE TRADING LLC" },
      ] },
      canvas: true,
      seeds: [
        { label: "denied party in a sanctioned country is caught", payload: { lc_number: "LC-1001", consignee_name: "TEHRAN MARINE TRADING LLC", consignee_country: "IR" }, fires: true },
        { label: "sanctioned country but a clean consignee stays silent on this rule", payload: { lc_number: "LC-1002", consignee_name: "HARBOUR FOODS LTD", consignee_country: "IR" }, fires: false },
        { label: "denied name moved to a non-sanctioned country is NOT caught by this composite", payload: { lc_number: "LC-1003", consignee_name: "TEHRAN MARINE TRADING LLC", consignee_country: "AE" }, fires: false },
        { label: "clean trade stays silent", payload: { lc_number: "LC-1004", consignee_name: "HARBOUR FOODS LTD", consignee_country: "NL" }, fires: false },
        { label: "edge: a spacing variant of the denied name (double space) is missed by exact matching", payload: { lc_number: "LC-1005", consignee_name: "TEHRAN  MARINE TRADING LLC", consignee_country: "IR" }, fires: false },
      ],
    },
    {
      key: "dual-use-description-mismatch", name: "LC dual-use HS code with mismatching goods description", step: "3", category: "sanctions", severity: "high",
      description: "A dual-use HS code whose goods description is not the one declared for that code is escalated as a possible mis-description.",
      condition: { kind: "all", conditions: [
        { kind: "field_equals", field: "hs_code", value: "854231" },
        { kind: "not", conditions: [{ kind: "field_equals", field: "goods_description", value: "ELECTRONIC INTEGRATED CIRCUITS" }] },
      ] },
      canvas: true,
      seeds: [
        { label: "dual-use code with a different description is escalated", payload: { lc_number: "LC-2001", hs_code: "854231", goods_description: "CONSUMER TOYS" }, fires: true },
        { label: "dual-use code with the declared description stays silent", payload: { lc_number: "LC-2002", hs_code: "854231", goods_description: "ELECTRONIC INTEGRATED CIRCUITS" }, fires: false },
        { label: "non dual-use code stays silent whatever the description", payload: { lc_number: "LC-2003", hs_code: "100630", goods_description: "RICE" }, fires: false },
        { label: "edge: a one-character difference in the HS code (854232) is a different code and stays silent", payload: { lc_number: "LC-2004", hs_code: "854232", goods_description: "CONSUMER TOYS" }, fires: false },
      ],
    },
  ],
  gaps: [
    FUZZY_NAME_GAP("2", "a denied-party name"),
    EVIDENCE_PACK_GAP("7"),
  ],
};

// ------------------------------------------------------------------------------------------------
// 023 Correspondent nostro/vostro monitoring
// ------------------------------------------------------------------------------------------------
const c023: CaseSpec = {
  id: "023",
  slug: "correspondent-nostro-vostro-monitoring",
  title: "Correspondent nostro/vostro settlement monitoring",
  channel: "api",
  fields: {
    statement_id: str, settlement_amount: dec, currency_pair: str, value_date: { type: "string", format: "date" },
    counterparty_bank_bic: str, nostro_account_id: str, direction: str,
  },
  required: ["statement_id", "settlement_amount", "currency_pair", "direction"],
  checkpoint: "off-profile-currency-pair",
  rules: [
    {
      key: "off-profile-currency-pair", name: "Nostro large settlement in an off-profile currency pair", step: "2", category: "aml", severity: "high",
      description: "A settlement at or above the size threshold in a currency pair outside the correspondent's expected set.",
      condition: { kind: "all", conditions: [
        { kind: "amount_gte", field: "settlement_amount", value: 1000000 },
        { kind: "not", conditions: [{ kind: "any", conditions: [
          { kind: "field_equals", field: "currency_pair", value: "EURUSD" },
          { kind: "field_equals", field: "currency_pair", value: "USDJPY" },
          { kind: "field_equals", field: "currency_pair", value: "GBPUSD" },
        ] }] },
      ] },
      canvas: true,
      seeds: [
        { label: "boundary: exactly the size threshold in an off-profile pair is flagged", payload: { statement_id: "ST-1", settlement_amount: 1000000, currency_pair: "USDCHF" }, fires: true },
        { label: "boundary: one cent under the threshold stays silent", payload: { statement_id: "ST-2", settlement_amount: 999999.99, currency_pair: "USDCHF" }, fires: false },
        { label: "large settlement in an expected pair stays silent", payload: { statement_id: "ST-3", settlement_amount: 5000000, currency_pair: "EURUSD" }, fires: false },
        { label: "each expected pair is silent (GBPUSD)", payload: { statement_id: "ST-4", settlement_amount: 2000000, currency_pair: "GBPUSD" }, fires: false },
        { label: "edge: an expected pair written in lower case (eurusd) is treated as off-profile", payload: { statement_id: "ST-5", settlement_amount: 2000000, currency_pair: "eurusd" }, fires: true },
      ],
    },
  ],
  gaps: [
    SEQUENCE_GAP("3", "round-tripping (an outbound leg matched to a return leg on the same counterparty inside a value-date window)"),
    EVIDENCE_PACK_GAP("7"),
  ],
};

// ------------------------------------------------------------------------------------------------
// 025 Trade-based money laundering
// ------------------------------------------------------------------------------------------------
const FIELD = (id: string) => ({ xpath: `/${id}`, fieldId: id });
const c025: CaseSpec = {
  id: "025",
  slug: "trade-based-money-laundering-detection",
  title: "Trade-based money laundering detection",
  channel: "mq",
  fields: {
    document_id: str, invoice_value: dec, declared_value: dec, market_price_reference: dec,
    price_deviation_pct: dec, hs_code: str, goods_description: str, shipment_weight: dec,
  },
  required: ["document_id", "invoice_value", "hs_code"],
  checkpoint: "invoice-deviation-derived",
  rules: [
    {
      key: "invoice-deviation-derived", name: "TBML invoice deviates from market price by 25 percent or more", step: "2", category: "aml", severity: "high",
      description: "price_deviation_pct (supplied by the feed as |invoice - market| / market x 100) at or above 25 flags an over- or under-invoiced trade.",
      condition: { kind: "amount_gte", field: "price_deviation_pct", value: 25 },
      canvas: true,
      seeds: [
        { label: "boundary: exactly 25 percent deviation is flagged", payload: { document_id: "TD-1", price_deviation_pct: 25 }, fires: true },
        { label: "boundary: 24.99 percent stays silent", payload: { document_id: "TD-2", price_deviation_pct: 24.99 }, fires: false },
        { label: "a heavily over-invoiced trade is flagged", payload: { document_id: "TD-3", price_deviation_pct: 310 }, fires: true },
        { label: "a clean trade at market price stays silent", payload: { document_id: "TD-4", price_deviation_pct: 0 }, fires: false },
      ],
    },
    {
      key: "invoice-above-market", name: "TBML invoice value above the market price reference", step: "2", category: "aml", severity: "medium",
      description: "Field-to-field comparison of invoice_value with market_price_reference in one record (no tolerance band).",
      condition: { kind: "all", conditions: [
        { kind: "compare", path: FIELD("invoice_value"), operator: "gt", otherPath: FIELD("market_price_reference") },
        { kind: "amount_gte", field: "invoice_value", value: 1 },
      ] },
      canvas: false,
      seeds: [
        { label: "invoice above the market reference is flagged", payload: { document_id: "TD-10", invoice_value: 1250, market_price_reference: 1000 }, fires: true },
        { label: "boundary: invoice equal to the market reference stays silent", payload: { document_id: "TD-11", invoice_value: 1000, market_price_reference: 1000 }, fires: false },
        { label: "under-invoiced trade is NOT flagged by this one-sided rule", payload: { document_id: "TD-12", invoice_value: 700, market_price_reference: 1000 }, fires: false },
        { label: "edge: one cent above the reference is flagged (no tolerance band exists)", payload: { document_id: "TD-13", invoice_value: 1000.01, market_price_reference: 1000 }, fires: true },
      ],
    },
    {
      key: "goods-hs-mismatch", name: "TBML goods description inconsistent with HS code", step: "3", category: "aml", severity: "high",
      description: "HS code 640411 (sports footwear) declared with a description that is not footwear.",
      condition: { kind: "all", conditions: [
        { kind: "field_equals", field: "hs_code", value: "640411" },
        { kind: "not", conditions: [{ kind: "field_equals", field: "goods_description", value: "SPORTS FOOTWEAR" }] },
      ] },
      canvas: true,
      seeds: [
        { label: "footwear HS code with a non-footwear description is flagged", payload: { document_id: "TD-20", hs_code: "640411", goods_description: "LAPTOP COMPUTERS" }, fires: true },
        { label: "footwear HS code with footwear description stays silent", payload: { document_id: "TD-21", hs_code: "640411", goods_description: "SPORTS FOOTWEAR" }, fires: false },
        { label: "a different HS code stays silent", payload: { document_id: "TD-22", hs_code: "847130", goods_description: "LAPTOP COMPUTERS" }, fires: false },
      ],
    },
    {
      key: "phantom-shipment", name: "TBML high invoice value with zero shipment weight", step: "3", category: "aml", severity: "critical",
      description: "An invoice of 10,000 or more for a shipment of zero weight suggests a phantom shipment.",
      condition: { kind: "all", conditions: [
        { kind: "compare", path: FIELD("shipment_weight"), operator: "lte", value: 0 },
        { kind: "amount_gte", field: "invoice_value", value: 10000 },
      ] },
      canvas: false,
      seeds: [
        { label: "boundary: zero weight and invoice exactly 10,000 is flagged", payload: { document_id: "TD-30", shipment_weight: 0, invoice_value: 10000 }, fires: true },
        { label: "boundary: zero weight but invoice 9,999.99 stays silent", payload: { document_id: "TD-31", shipment_weight: 0, invoice_value: 9999.99 }, fires: false },
        { label: "real weight with a large invoice stays silent", payload: { document_id: "TD-32", shipment_weight: 1200, invoice_value: 50000 }, fires: false },
      ],
    },
  ],
  gaps: [
    DEVIATION_GAP("2", "invoice deviation from the market price reference"),
    EVIDENCE_PACK_GAP("7"),
  ],
};

// ------------------------------------------------------------------------------------------------
// 026 Mortgage lending fraud
// ------------------------------------------------------------------------------------------------
const c026: CaseSpec = {
  id: "026",
  slug: "mortgage-lending-fraud-rules",
  title: "Mortgage lending fraud rules",
  channel: "api",
  fields: {
    application_id: str, declared_income: dec, verified_income: dec, income_gap_amount: dec,
    appraised_value: dec, loan_to_value_ratio: dec, occupancy_type: str,
  },
  required: ["application_id", "declared_income", "loan_to_value_ratio"],
  checkpoint: "income-gap-derived",
  rules: [
    {
      key: "income-gap-derived", name: "Mortgage declared income exceeds verified income by 25000 or more", step: "2", category: "fraud", severity: "high",
      description: "income_gap_amount (supplied by the feed as declared - verified income) at or above 25,000 flags income misrepresentation.",
      condition: { kind: "amount_gte", field: "income_gap_amount", value: 25000 },
      canvas: true,
      seeds: [
        { label: "boundary: a gap of exactly 25,000 is flagged", payload: { application_id: "AP-1", income_gap_amount: 25000 }, fires: true },
        { label: "boundary: a gap of 24,999.99 stays silent", payload: { application_id: "AP-2", income_gap_amount: 24999.99 }, fires: false },
        { label: "a clean application with no gap stays silent", payload: { application_id: "AP-3", income_gap_amount: 0 }, fires: false },
      ],
    },
    {
      key: "declared-above-verified", name: "Mortgage declared income above verified income", step: "2", category: "fraud", severity: "medium",
      description: "Field-to-field comparison of declared_income with verified_income in one record (no tolerance band).",
      condition: { kind: "all", conditions: [
        { kind: "compare", path: FIELD("declared_income"), operator: "gt", otherPath: FIELD("verified_income") },
        { kind: "amount_gte", field: "declared_income", value: 1 },
      ] },
      canvas: false,
      seeds: [
        { label: "declared income above verified income is flagged", payload: { application_id: "AP-10", declared_income: 120000, verified_income: 80000 }, fires: true },
        { label: "boundary: declared equal to verified stays silent", payload: { application_id: "AP-11", declared_income: 90000, verified_income: 90000 }, fires: false },
        { label: "declared below verified stays silent", payload: { application_id: "AP-12", declared_income: 70000, verified_income: 90000 }, fires: false },
      ],
    },
    {
      key: "ltv-outlier", name: "Mortgage loan-to-value at or above 95 percent", step: "3", category: "fraud", severity: "high",
      description: "A loan-to-value ratio of 95 or more is an outlier that needs underwriting review.",
      condition: { kind: "amount_gte", field: "loan_to_value_ratio", value: 95 },
      canvas: true,
      seeds: [
        { label: "boundary: exactly 95 is flagged", payload: { application_id: "AP-20", loan_to_value_ratio: 95 }, fires: true },
        { label: "boundary: 94.99 stays silent", payload: { application_id: "AP-21", loan_to_value_ratio: 94.99 }, fires: false },
        { label: "well above is flagged", payload: { application_id: "AP-22", loan_to_value_ratio: 110 }, fires: true },
        { label: "edge: a ratio supplied as the text \"96%\" is not numeric, so it is silently NOT flagged", payload: { application_id: "AP-23", loan_to_value_ratio: "96%" }, fires: false },
      ],
    },
  ],
  gaps: [
    DEVIATION_GAP("3", "an appraisal-value outlier against comparable sales"),
    EVIDENCE_PACK_GAP("7"),
  ],
};

// ------------------------------------------------------------------------------------------------
// 027 Treasury FX trading compliance
// ------------------------------------------------------------------------------------------------
const c027: CaseSpec = {
  id: "027",
  slug: "treasury-fx-trading-compliance",
  title: "Treasury FX trading compliance",
  channel: "api",
  fields: {
    trade_id: str, trade_notional: dec, counterparty_id: str, counterparty_limit: dec,
    executed_rate: dec, market_rate: dec, reporting_threshold: dec,
  },
  required: ["trade_id", "trade_notional", "counterparty_id"],
  checkpoint: "counterparty-limit-breach",
  rules: [
    {
      key: "large-trade-reporting", name: "FX trade at or above the reporting size", step: "2", category: "aml", severity: "medium",
      description: "A trade notional at or above 10,000,000 must be reported.",
      condition: { kind: "amount_gte", field: "trade_notional", value: 10000000 },
      canvas: true,
      seeds: [
        { label: "boundary: exactly the reporting size is flagged", payload: { trade_id: "FX-1", trade_notional: 10000000 }, fires: true },
        { label: "boundary: one unit under stays silent", payload: { trade_id: "FX-2", trade_notional: 9999999 }, fires: false },
        { label: "a routine trade stays silent", payload: { trade_id: "FX-3", trade_notional: 250000 }, fires: false },
      ],
    },
    {
      key: "counterparty-limit-breach", name: "FX single trade exceeds the counterparty limit", step: "3", category: "fraud", severity: "high",
      description: "Field-to-field comparison of trade_notional with the counterparty_limit carried on the same confirmation.",
      condition: { kind: "all", conditions: [
        { kind: "compare", path: FIELD("trade_notional"), operator: "gt", otherPath: FIELD("counterparty_limit") },
        { kind: "amount_gte", field: "counterparty_limit", value: 1 },
      ] },
      canvas: false,
      seeds: [
        { label: "a trade above the limit is flagged", payload: { trade_id: "FX-10", trade_notional: 6000000, counterparty_limit: 5000000 }, fires: true },
        { label: "boundary: a trade exactly at the limit stays silent", payload: { trade_id: "FX-11", trade_notional: 5000000, counterparty_limit: 5000000 }, fires: false },
        { label: "a trade under the limit stays silent", payload: { trade_id: "FX-12", trade_notional: 1000000, counterparty_limit: 5000000 }, fires: false },
      ],
    },
    {
      key: "off-market-rate", name: "FX executed rate above the market rate", step: "3", category: "fraud", severity: "medium",
      description: "Field-to-field comparison of executed_rate with market_rate in one record (no tolerance band).",
      condition: { kind: "all", conditions: [
        { kind: "compare", path: FIELD("executed_rate"), operator: "gt", otherPath: FIELD("market_rate") },
        { kind: "amount_gte", field: "market_rate", value: 0.0001 },
      ] },
      canvas: false,
      seeds: [
        { label: "an executed rate above market is flagged", payload: { trade_id: "FX-20", executed_rate: 1.0925, market_rate: 1.0850 }, fires: true },
        { label: "boundary: executed rate equal to market stays silent", payload: { trade_id: "FX-21", executed_rate: 1.0850, market_rate: 1.0850 }, fires: false },
        { label: "an executed rate below market is NOT flagged by this one-sided rule", payload: { trade_id: "FX-22", executed_rate: 1.0800, market_rate: 1.0850 }, fires: false },
      ],
    },
  ],
  gaps: [
    SEQUENCE_GAP("3", "same-session notional summed per counterparty against the counterparty limit"),
    DEVIATION_GAP("3", "an executed-rate deviation from the market rate (a tolerance in basis points)"),
    EVIDENCE_PACK_GAP("7"),
  ],
};

// ------------------------------------------------------------------------------------------------
// 028 Open banking / PSD2 API compliance
// ------------------------------------------------------------------------------------------------
const c028: CaseSpec = {
  id: "028",
  slug: "open-banking-psd2-api-compliance",
  title: "Open banking PSD2 API compliance",
  channel: "api",
  fields: {
    request_id: str, consent_id: str, consent_scope: str, requested_data: str,
    sca_method: str, tpp_certificate_status: str, access_token_ttl: { type: "integer" },
  },
  required: ["request_id", "consent_id", "consent_scope", "requested_data"],
  checkpoint: "out-of-consent-scope",
  rules: [
    {
      key: "out-of-consent-scope", name: "PSD2 request outside the granted consent scope", step: "2", category: "fraud", severity: "critical",
      description: "The requested data category is not contained in the consent_scope the PSU granted.",
      condition: { kind: "not", conditions: [
        { kind: "compare", path: FIELD("consent_scope"), operator: "contains", otherPath: FIELD("requested_data") },
      ] },
      canvas: false,
      seeds: [
        { label: "transactions requested under an accounts+balances consent is flagged", payload: { request_id: "RQ-1", consent_scope: "accounts,balances", requested_data: "transactions" }, fires: true },
        { label: "balances requested under an accounts+balances consent stays silent", payload: { request_id: "RQ-2", consent_scope: "accounts,balances", requested_data: "balances" }, fires: false },
        { label: "edge: a requested category written in a different case (Balances) is treated as out of scope", payload: { request_id: "RQ-3", consent_scope: "accounts,balances", requested_data: "Balances" }, fires: true },
      ],
    },
    {
      key: "sca-missing", name: "PSD2 payment request without strong customer authentication", step: "3", category: "fraud", severity: "high",
      description: "No SCA method recorded on the request.",
      condition: { kind: "compare", path: FIELD("sca_method"), operator: "notExists" },
      canvas: false,
      seeds: [
        { label: "no SCA method recorded is flagged", payload: { request_id: "RQ-10" }, fires: true },
        { label: "an SCA method recorded stays silent", payload: { request_id: "RQ-11", sca_method: "SMS_OTP" }, fires: false },
        { label: "edge: an empty-string SCA method counts as missing", payload: { request_id: "RQ-12", sca_method: "" }, fires: true },
      ],
    },
    {
      key: "certificate-or-token-expiry", name: "PSD2 expired TPP certificate or over-long access token", step: "3", category: "fraud", severity: "high",
      description: "The TPP certificate is not valid, or the access token lives longer than 3,600 seconds.",
      condition: { kind: "any", conditions: [
        { kind: "field_equals", field: "tpp_certificate_status", value: "EXPIRED" },
        { kind: "amount_gte", field: "access_token_ttl", value: 3601 },
      ] },
      canvas: true,
      seeds: [
        { label: "an expired TPP certificate is flagged", payload: { request_id: "RQ-20", tpp_certificate_status: "EXPIRED", access_token_ttl: 600 }, fires: true },
        { label: "boundary: a token of exactly 3,601 seconds is flagged", payload: { request_id: "RQ-21", tpp_certificate_status: "VALID", access_token_ttl: 3601 }, fires: true },
        { label: "boundary: a token of exactly 3,600 seconds stays silent", payload: { request_id: "RQ-22", tpp_certificate_status: "VALID", access_token_ttl: 3600 }, fires: false },
        { label: "a valid certificate and a short token stay silent", payload: { request_id: "RQ-23", tpp_certificate_status: "VALID", access_token_ttl: 300 }, fires: false },
      ],
    },
  ],
  gaps: [
    {
      key: "pentest-evidence-in-pack", step: "8",
      title: "the suite evidence pack carries the latest pentest sweep result for the API routes",
      ref: "apps/api/src/modules/evidencePack.ts (EvidenceInput has suite, scheme, schemaHash and cases only; no pentest section)",
      todo: "needs-product: step 8 says the latest pentest sweep for the open banking routes is pulled into the same evidence pack. The pack builder has no such section and nothing links the pentest sweep (sit/lib/pentest) to a suite. Do not weaken this assertion; fix the product.",
    },
    EVIDENCE_PACK_GAP("7"),
  ],
};

// ------------------------------------------------------------------------------------------------
// 029 Merchant acquiring fraud
// ------------------------------------------------------------------------------------------------
const c029: CaseSpec = {
  id: "029",
  slug: "merchant-acquiring-fraud-rules",
  title: "Merchant acquiring fraud rules",
  channel: "api",
  fields: {
    merchant_id: str, merchant_mcc_code: str, transaction_velocity: { type: "integer" },
    average_ticket_size: dec, chargeback_ratio: dec,
  },
  required: ["merchant_id", "merchant_mcc_code"],
  checkpoint: "factoring-pattern",
  rules: [
    {
      key: "mcc-misdeclaration", name: "Acquiring grocery MCC with a very high average ticket", step: "2", category: "fraud", severity: "high",
      description: "MCC 5411 (grocery) with an average ticket of 1,500 or more is inconsistent with the declared profile.",
      condition: { kind: "all", conditions: [
        { kind: "field_equals", field: "merchant_mcc_code", value: "5411" },
        { kind: "amount_gte", field: "average_ticket_size", value: 1500 },
      ] },
      canvas: true,
      seeds: [
        { label: "boundary: grocery MCC with an average ticket of exactly 1,500 is flagged", payload: { merchant_id: "M-1", merchant_mcc_code: "5411", average_ticket_size: 1500 }, fires: true },
        { label: "boundary: grocery MCC with 1,499.99 stays silent", payload: { merchant_id: "M-2", merchant_mcc_code: "5411", average_ticket_size: 1499.99 }, fires: false },
        { label: "a high ticket under a jewellery MCC stays silent", payload: { merchant_id: "M-3", merchant_mcc_code: "5944", average_ticket_size: 4000 }, fires: false },
        { label: "edge: the MCC supplied as a number 5411 still matches by text comparison", payload: { merchant_id: "M-4", merchant_mcc_code: 5411, average_ticket_size: 2000 }, fires: true },
      ],
    },
    {
      key: "chargeback-ratio", name: "Acquiring chargeback ratio at or above 1 percent", step: "3", category: "fraud", severity: "high",
      description: "A chargeback ratio of 1.0 percent or more needs acquirer risk review.",
      condition: { kind: "amount_gte", field: "chargeback_ratio", value: 1 },
      canvas: true,
      seeds: [
        { label: "boundary: exactly 1.0 percent is flagged", payload: { merchant_id: "M-10", chargeback_ratio: 1 }, fires: true },
        { label: "boundary: 0.99 percent stays silent", payload: { merchant_id: "M-11", chargeback_ratio: 0.99 }, fires: false },
        { label: "a clean merchant stays silent", payload: { merchant_id: "M-12", chargeback_ratio: 0.1 }, fires: false },
      ],
    },
    {
      key: "factoring-pattern", name: "Acquiring transaction factoring pattern", step: "3", category: "fraud", severity: "critical",
      description: "High transaction velocity combined with a high average ticket suggests transaction laundering / factoring.",
      condition: { kind: "all", conditions: [
        { kind: "amount_gte", field: "transaction_velocity", value: 200 },
        { kind: "amount_gte", field: "average_ticket_size", value: 3000 },
      ] },
      canvas: true,
      seeds: [
        { label: "boundary: velocity 200 and ticket 3,000 together are flagged", payload: { merchant_id: "M-20", transaction_velocity: 200, average_ticket_size: 3000 }, fires: true },
        { label: "boundary: velocity 199 stays silent", payload: { merchant_id: "M-21", transaction_velocity: 199, average_ticket_size: 3000 }, fires: false },
        { label: "boundary: ticket 2,999.99 stays silent", payload: { merchant_id: "M-22", transaction_velocity: 500, average_ticket_size: 2999.99 }, fires: false },
        { label: "a normal merchant stays silent", payload: { merchant_id: "M-23", transaction_velocity: 40, average_ticket_size: 55 }, fires: false },
      ],
    },
  ],
  gaps: [
    SEQUENCE_GAP("3", "factoring detected from a merchant's own transaction history rather than pre-aggregated velocity and ticket fields"),
    EVIDENCE_PACK_GAP("7"),
  ],
  feederPlan: {
    messageCount: 2400,
    windowStart: "2026-11-27T00:00:00.000Z",
    windowEnd: "2026-11-27T04:00:00.000Z",
    spikes: [{ startMinute: 60, endMinute: 120, multiplier: 5, label: "holiday peak hour" }],
  },
};

// ------------------------------------------------------------------------------------------------
// 030 Cross-border remittance / MTO sanctions
// ------------------------------------------------------------------------------------------------
const c030: CaseSpec = {
  id: "030",
  slug: "cross-border-remittance-mto-sanctions",
  title: "Cross-border remittance MTO sanctions screening",
  channel: "api",
  fields: {
    transfer_id: str, sender_name: str, receiver_name: str, send_amount: dec,
    corridor_country: str, structuring_window_count: { type: "integer" }, pep_match: str,
  },
  required: ["transfer_id", "send_amount", "corridor_country"],
  checkpoint: "structuring-pattern",
  rules: [
    {
      key: "sanctioned-corridor-name", name: "Remittance to a sanctioned corridor with a listed receiver", step: "2", category: "sanctions", severity: "critical",
      description: "A transfer into a sanctioned corridor country whose receiver matches a listed name.",
      condition: { kind: "all", conditions: [
        { kind: "country_in", field: "corridor_country", values: SANCTIONED },
        { kind: "field_equals", field: "receiver_name", value: "AL NOOR EXCHANGE" },
      ] },
      canvas: true,
      seeds: [
        { label: "listed receiver in a sanctioned corridor is caught", payload: { transfer_id: "RM-1", corridor_country: "SY", receiver_name: "AL NOOR EXCHANGE" }, fires: true },
        { label: "sanctioned corridor with an unlisted receiver stays silent on this rule", payload: { transfer_id: "RM-2", corridor_country: "SY", receiver_name: "MARIA GARCIA" }, fires: false },
        { label: "listed receiver in an open corridor stays silent on this composite", payload: { transfer_id: "RM-3", corridor_country: "PH", receiver_name: "AL NOOR EXCHANGE" }, fires: false },
        { label: "edge: the corridor written as a lower-case code (sy) is missed", payload: { transfer_id: "RM-4", corridor_country: "sy", receiver_name: "AL NOOR EXCHANGE" }, fires: false },
      ],
    },
    {
      key: "structuring-pattern", name: "Remittance structuring: several sub-threshold sends", step: "3", category: "aml", severity: "high",
      description: "Three or more sends from one sender in the window (count supplied by the feed), each under 1,000.",
      condition: { kind: "all", conditions: [
        { kind: "amount_gte", field: "structuring_window_count", value: 3 },
        { kind: "not", conditions: [{ kind: "amount_gte", field: "send_amount", value: 1000 }] },
      ] },
      canvas: true,
      seeds: [
        { label: "boundary: third sub-threshold send (999.99) is flagged", payload: { transfer_id: "RM-10", structuring_window_count: 3, send_amount: 999.99 }, fires: true },
        { label: "boundary: a send of exactly 1,000 is itself reportable and is not part of this pattern", payload: { transfer_id: "RM-11", structuring_window_count: 3, send_amount: 1000 }, fires: false },
        { label: "boundary: only two sends in the window stays silent", payload: { transfer_id: "RM-12", structuring_window_count: 2, send_amount: 500 }, fires: false },
        { label: "a single ordinary send stays silent", payload: { transfer_id: "RM-13", structuring_window_count: 1, send_amount: 200 }, fires: false },
      ],
    },
    {
      key: "pep-match", name: "Remittance with a PEP match", step: "2", category: "aml", severity: "high",
      description: "The sender or receiver was screened as a politically exposed person.",
      condition: { kind: "field_equals", field: "pep_match", value: "true" },
      canvas: true,
      seeds: [
        { label: "a PEP match is flagged", payload: { transfer_id: "RM-20", pep_match: "true" }, fires: true },
        { label: "no PEP match stays silent", payload: { transfer_id: "RM-21", pep_match: "false" }, fires: false },
      ],
    },
  ],
  gaps: [
    SEQUENCE_GAP("3", "structuring (several sub-threshold sends from the same sender inside a window) is counted by the platform, not pre-counted by the feed"),
    FUZZY_NAME_GAP("2", "a sender or receiver name"),
    EVIDENCE_PACK_GAP("7"),
  ],
};

// ------------------------------------------------------------------------------------------------
// 031 Asset management OMS testing (FIX)
// ------------------------------------------------------------------------------------------------
const c031: CaseSpec = {
  id: "031",
  stepMap: { rules: "2", dataset: "3", run: "4", review: "5", evidence: "6" },
  slug: "asset-management-oms-testing",
  title: "Asset management OMS FIX order lifecycle testing",
  channel: "file",
  fields: {
    cl_ord_id: str, side: str, ord_type: str, last_qty: dec, alloc_qty: dec, settl_date: { type: "string", format: "date" },
    market_country: str, order_notional: dec,
  },
  required: ["cl_ord_id", "side", "ord_type"],
  checkpoint: "fill-not-equal-allocation",
  rules: [
    {
      key: "restricted-market-routing", name: "OMS order routed to a restricted market", step: "2", category: "sanctions", severity: "high",
      description: "An order routed to a market in a restricted country.",
      condition: { kind: "country_in", field: "market_country", values: ["KP", "IR", "SY"] },
      canvas: true,
      seeds: [
        { label: "an order routed to a restricted market is flagged", payload: { cl_ord_id: "ORD-1", market_country: "KP" }, fires: true },
        { label: "an order routed to an open market stays silent", payload: { cl_ord_id: "ORD-2", market_country: "GB" }, fires: false },
      ],
    },
    {
      key: "order-value-threshold", name: "OMS order notional at or above the pre-trade threshold", step: "2", category: "fraud", severity: "medium",
      description: "An order notional at or above 25,000,000 needs a pre-trade check.",
      condition: { kind: "amount_gte", field: "order_notional", value: 25000000 },
      canvas: true,
      seeds: [
        { label: "boundary: exactly the threshold is flagged", payload: { cl_ord_id: "ORD-10", order_notional: 25000000 }, fires: true },
        { label: "boundary: one unit under stays silent", payload: { cl_ord_id: "ORD-11", order_notional: 24999999 }, fires: false },
      ],
    },
    {
      key: "fill-not-equal-allocation", name: "OMS allocated quantity differs from filled quantity (one joined record)", step: "2", category: "fraud", severity: "high",
      description: "Field-to-field comparison of alloc_qty with last_qty, valid only when both sit on one record (a pre-joined order/fill/allocation row).",
      condition: { kind: "all", conditions: [
        { kind: "compare", path: FIELD("alloc_qty"), operator: "ne", otherPath: FIELD("last_qty") },
        { kind: "amount_gte", field: "last_qty", value: 1 },
      ] },
      canvas: false,
      seeds: [
        { label: "a deliberately broken allocation (alloc 900 vs fill 1000) is caught", payload: { cl_ord_id: "ORD-20", last_qty: 1000, alloc_qty: 900 }, fires: true },
        { label: "a clean full fill allocated in full stays silent", payload: { cl_ord_id: "ORD-21", last_qty: 1000, alloc_qty: 1000 }, fires: false },
        { label: "boundary: a one-share over-allocation is caught", payload: { cl_ord_id: "ORD-22", last_qty: 1000, alloc_qty: 1001 }, fires: true },
      ],
    },
  ],
  gaps: [
    {
      key: "cross-message-allocation", step: "2",
      title: "a rule on an AllocationInstruction compares AllocQty with the LastQty of a different, linked ExecutionReport",
      ref: "IMP-BUC069 (apps/api/src/modules/assertionEvaluation.ts:78-110 knows no assertion over two messages); the case's own Capabilities row says no run proves AllocQty against a different message's LastQty",
      todo: "needs-product: a rule is bound to one message type and resolves paths in that type only, so the fill-equals-allocation check works only on a pre-joined record. FIX sends the fill and the allocation as separate messages linked by ClOrdID. Do not weaken this assertion; fix the product.",
    },
    {
      key: "fix-tag-labels", step: "1",
      title: "FIX tag names such as ClOrdID and LastQty read as business names in the field browser",
      ref: "apps/api/src/modules/schemaParser.ts titleFromKey() (a space is inserted before every capital letter, so ClOrdID reads \"Cl Ord I D\")",
      todo: "needs-product: importing the tag names as the FIX spec spells them gives labels like \"Cl Ord I D\" and \"Last Qty\". The case promises tags \"browsable with business names\"; acronym handling in titleFromKey() is the gap. Do not weaken this assertion; fix the product.",
    },
    EVIDENCE_PACK_GAP("6"),
  ],
};

export const BANKING_SPECS: CaseSpec[] = [c021, c022, c023, c025, c026, c027, c028, c029, c030, c031];

export function stepMapOf(spec: CaseSpec): StepMap {
  return { ...STANDARD_STEPS, ...spec.stepMap };
}

function expandSteps(text: string): number[] {
  const out: number[] = [];
  for (const part of text.split(",")) {
    const [a, b] = part.trim().split("-").map(Number);
    if (a === undefined || Number.isNaN(a)) continue;
    for (let n = a; n <= (b ?? a); n++) out.push(n);
  }
  return out;
}

/**
 * The workflow steps this case's live journey asserts (a passing test) and the steps it documents
 * as a needs-product gap (a node:test todo that asserts the correct behaviour and fails today).
 * Read by scripts/business-cases/build-test-coverage.ts so the coverage matrix and the tests
 * cannot drift apart.
 */
export function coveredSteps(spec: CaseSpec): { asserted: number[]; gaps: number[] } {
  const m = stepMapOf(spec);
  const asserted = new Set<number>([
    ...expandSteps(m.schema), ...expandSteps(m.rules), ...expandSteps(m.dataset),
    ...expandSteps(m.run), ...expandSteps(m.review), ...expandSteps(m.evidence),
  ]);
  if (spec.feederPlan) asserted.add(8);
  const gaps = new Set<number>(spec.gaps.flatMap((g) => expandSteps(g.step)));
  return { asserted: [...asserted].sort((a, b) => a - b), gaps: [...gaps].sort((a, b) => a - b) };
}

export function requiredFieldsOf(spec: CaseSpec): string[] {
  return spec.required;
}

/** A JSON Schema (draft-07) for the case's step-1 scheme, importable through POST /api/v1/schemas. */
export function jsonSchemaFor(spec: CaseSpec, msgType: string) {
  const properties: Record<string, Record<string, string>> = {};
  for (const [name, f] of Object.entries(spec.fields)) properties[name] = f.format ? { type: f.type, format: f.format } : { type: f.type };
  return {
    $schema: "http://json-schema.org/draft-07/schema#",
    title: msgType,
    type: "object",
    properties,
    required: spec.required,
  };
}

type CanvasNode = { id: string; kind: string; conditionKind?: string; field?: string; value?: unknown; values?: unknown[] };

/**
 * A structured Rule Canvas document (nodes + edges, schema garviq.rule.canvas.v1) for a legacy
 * condition tree: every leaf is a condition node, every all/any/not is a logic node fed by its
 * children, and the root feeds the outcome node. POST /api/v1/rules/canvas/simulate takes it as is.
 */
export function canvasDocFor(rule: RuleSpec) {
  const nodes: CanvasNode[] = [{ id: "in", kind: "input" }, { id: "out", kind: "outcome" }];
  const edges: Array<{ from: string; to: string }> = [];
  let n = 0;
  const build = (cond: Record<string, unknown>): string => {
    const id = `n${++n}`;
    const kind = String(cond.kind);
    if (kind === "all" || kind === "any" || kind === "not") {
      nodes.push({ id, kind });
      for (const child of cond.conditions as Array<Record<string, unknown>>) edges.push({ from: build(child), to: id });
      return id;
    }
    const node: CanvasNode = { id, kind: "condition", conditionKind: kind, field: String(cond.field) };
    if (cond.values !== undefined) node.values = cond.values as unknown[];
    if (cond.value !== undefined) node.value = cond.value;
    nodes.push(node);
    return id;
  };
  edges.push({ from: build(rule.condition), to: "out" });
  return { schema: "garviq.rule.canvas.v1", name: rule.name, category: rule.category, severity: rule.severity, description: rule.description, nodes, edges };
}

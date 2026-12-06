// Business case 021 (docs/business-cases/021-private-banking-wealth-kyc-onboarding.md), Banking & Payments: a private-bank onboarding compliance lead models the client KYC profile, authors the PEP / high-risk-jurisdiction and net-worth / unverified-source EDD escalation rules, proves seeded profiles escalate and clean ones do not, has the composite rule approved by a named second reviewer, and puts the suite on a recurring Schedule.
//
// Permanent regression coverage written for IMP-BUC117 (the banking-payments SIT coverage backlog).
// Everything runs over the live API, the same calls the console screens make, so it needs the
// deployed stack (release gate, out-of-container tier) and no browser. The case's scheme, rules,
// seeded scenarios and documented gaps are data in sit/lib/business-cases/banking-specs.ts, driven
// by sit/lib/business-cases/banking-journey.ts, and the same data is proven DB-free in
// tests/business-case-banking-specs.test.ts.
//
// Gaps, not passes: anything the case's text or Capabilities table promises that the product does
// not do today is registered as a node:test `todo` marked needs-product (BC021-G-*). It asserts
// the CORRECT behaviour and fails today by design; never weaken it to get green, fix the product.
// Scope note, per the case's own "What Sand Bench does not do here": every value is synthetic and
// the channel is a simulator unless the stack has the real adapter configured.
import { registerBankingCase, registerSchedule } from "../lib/business-cases/banking-journey.ts";
import { BANKING_SPECS } from "../lib/business-cases/banking-specs.ts";

const spec = BANKING_SPECS.find((s) => s.id === "021");
if (!spec) throw new Error("banking spec 021 is missing");
registerBankingCase(spec);
registerSchedule(spec);

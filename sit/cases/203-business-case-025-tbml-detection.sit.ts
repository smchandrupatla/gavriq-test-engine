// Business case 025 (docs/business-cases/025-trade-based-money-laundering-detection.md), Banking & Payments: a trade-AML analyst models the trade-document fields, authors the invoice-deviation, invoice-above-market (field-to-field), HS-code mismatch and phantom-shipment rules, and proves seeded documents; computing the deviation inside the rule is a documented gap.
//
// Permanent regression coverage written for IMP-BUC117 (the banking-payments SIT coverage backlog).
// Everything runs over the live API, the same calls the console screens make, so it needs the
// deployed stack (release gate, out-of-container tier) and no browser. The case's scheme, rules,
// seeded scenarios and documented gaps are data in sit/lib/business-cases/banking-specs.ts, driven
// by sit/lib/business-cases/banking-journey.ts, and the same data is proven DB-free in
// tests/business-case-banking-specs.test.ts.
//
// Gaps, not passes: anything the case's text or Capabilities table promises that the product does
// not do today is registered as a node:test `todo` marked needs-product (BC025-G-*). It asserts
// the CORRECT behaviour and fails today by design; never weaken it to get green, fix the product.
// Scope note, per the case's own "What Sand Bench does not do here": every value is synthetic and
// the channel is a simulator unless the stack has the real adapter configured.
import { registerBankingCase } from "../lib/business-cases/banking-journey.ts";
import { BANKING_SPECS } from "../lib/business-cases/banking-specs.ts";

const spec = BANKING_SPECS.find((s) => s.id === "025");
if (!spec) throw new Error("banking spec 025 is missing");
registerBankingCase(spec);

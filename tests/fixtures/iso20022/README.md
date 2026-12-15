# ISO 20022 fixtures (Payments Clearing and Settlement 2025-2026)

| File | Role |
|------|------|
| `pacs.008.001.14.xsd` | Full FIToFICustomerCreditTransferV14 schema |
| `pacs.008.001.14-mdr-excerpt.md` | MDR Part 2 excerpt for **section 6 pacs.008.001.14** (paired definition for validation) |

Source: ISO 20022 MDR Part 2 — Payments Clearing and Settlement Maintenance 2025-2026 (approved Payments SEG 12 Jan 2026).

Used by:
- `tests/iso20022-pacs008-import.test.ts`
- `sit/cases/55-iso-pacs008-import.sit.ts` (post-deploy validate → upload → verify → clear)

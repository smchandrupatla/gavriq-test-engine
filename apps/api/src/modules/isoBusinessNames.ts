import { defined } from "../kernel/assert.ts";
/**
 * ISO 20022 business names from XML tags.
 *
 * ISO 20022 builds every XML tag by abbreviating the business name word by word from a
 * published abbreviation list (CreationDateTime -> CreDtTm, AccountManagementStatusReport
 * -> AcctMgmtStsRpt). An XSD carries only the tags, so a scheme imported without its MDR
 * Markdown ends up labelled "Cre Dt Tm". This reverses the abbreviation so operators see
 * "Creation Date Time". Tokens not in the list are kept as written.
 */

const WORDS: Record<string, string> = {
  Accptd: "Accepted", Accptnc: "Acceptance", Acct: "Account", Actl: "Actual", Actn: "Action", Addtl: "Additional",
  Adjstmnt: "Adjustment", Adr: "Address", Agrd: "Agreed", Agt: "Agent", Algo: "Algorithm", Allwd: "Allowed", Amdmnt: "Amendment",
  Amt: "Amount", Appl: "Application", Apprvl: "Approval", Assgne: "Assignee", Assgnmt: "Assignment", Assgnr: "Assignor",
  Attchmnt: "Attachment", Authstn: "Authorisation", Avlbl: "Available", Bal: "Balance", Bk: "Bank", Blckd: "Blocked",
  Bldg: "Building", Bnfcry: "Beneficiary", Bookg: "Booking", Br: "Bearer", Brnch: "Branch", Btch: "Batch", Bx: "Box",
  Ccy: "Currency", Cd: "Code", Cdt: "Credit", Cdtr: "Creditor", Chanl: "Channel", Chng: "Change", Chq: "Cheque",
  Chrg: "Charge", Chrgs: "Charges", Clr: "Clearing", Clsd: "Closed", Clsr: "Closure", Clssfctn: "Classification",
  Cmplnc: "Compliance", Cmpny: "Company", Cnfrmd: "Confirmed", Cnsnt: "Consent", Cnt: "Count", Cntct: "Contact", Cond: "Condition",
  Corp: "Corporate", Cpcty: "Capacity", Cre: "Creation", Cstdn: "Custodian", Cstmr: "Customer", Ctct: "Contact",
  Ctgy: "Category", Ctrct: "Contract", Ctrl: "Control", Ctry: "Country", Cxl: "Cancellation", Dbt: "Debit",
  Dbtr: "Debtor", Dept: "Department", Desc: "Description", Dflt: "Default", Dgst: "Digest", Dlvry: "Delivery",
  Doc: "Document", Domn: "Domain", Drctn: "Direction", Dsbld: "Disabled", Dstn: "Destination", Dstrct: "District",
  Dt: "Date", Dtls: "Details", Dvdd: "Dividend", Dvsn: "Division", Elctrnc: "Electronic", Emplr: "Employer",
  Envlp: "Envelope", Eqvt: "Equivalent", Err: "Error", Exctn: "Execution", Exstg: "Existing", Fin: "Financial",
  Flr: "Floor", Fmly: "Family", Fnd: "Fund", Fr: "From", Frmt: "Format", Frqcy: "Frequency", Fwd: "Forward",
  Gnrl: "General", Grp: "Group", Hdr: "Header", Hldr: "Holder", Hst: "History", Id: "Identification",
  Idr: "Identifier", Ind: "Indicator", Inf: "Information", Initg: "Initiating", Initn: "Initiation",
  Instd: "Instructed", Instg: "Instructing", Instn: "Institution", Instr: "Instruction", Instrm: "Instrument",
  Intr: "Interest", Intrmy: "Intermediary", Invstmt: "Investment", Invstr: "Investor", Isse: "Issue", Issr: "Issuer",
  Jrsdctn: "Jurisdiction", Lang: "Language", Lcl: "Local", Lctn: "Location", Lgl: "Legal", Lmt: "Limit", Lvl: "Level",
  Mbr: "Member", Mgmt: "Management", Mkt: "Market", Mmb: "Member", Mndt: "Mandate", Mnth: "Month", Mob: "Mobile",
  Msg: "Message", Mtd: "Method", Mtrty: "Maturity", Nb: "Number", Nbld: "Enabled", Nm: "Name", Ntfctn: "Notification",
  Ntnlty: "Nationality", Ntries: "Entries", Ntry: "Entry", Nxt: "Next", Ocptn: "Occupation", Ocrnc: "Occurrence",
  Opng: "Opening", Ordr: "Order", Org: "Organisation", Orgnl: "Original", Orgtr: "Originator", Othr: "Other",
  Ownr: "Owner", Pdg: "Pending", Pg: "Page", Pgntn: "Pagination", Phne: "Phone", Plc: "Place", Pmt: "Payment",
  Poolg: "Pooling", Prctc: "Practice", Prd: "Period", Prfl: "Profile", Prfrd: "Preferred", Prfx: "Prefix",
  Profrm: "Proforma", Prtry: "Proprietary", Prty: "Priority", Prvc: "Province", Prvs: "Previous", Prvt: "Private",
  Prxy: "Proxy", Pst: "Post", Pt: "Point", Pstl: "Postal", Pstn: "Position", Pties: "Parties", Pty: "Party", Purp: "Purpose",
  Pwr: "Power", Qty: "Quantity", Rcpt: "Recipient", Rcrd: "Record", Rcvr: "Receiver", Ref: "Reference",
  Refs: "References", Regn: "Registration", Reqd: "Requested", Res: "Residence", Rfrd: "Referred", Rgltr: "Regulator",
  Rgltry: "Regulatory", Rjct: "Reject", Rjctd: "Rejected", Rltd: "Related", Rltsh: "Relationship", Rmt: "Remittance",
  Rpt: "Report", Rptg: "Reporting", Rqst: "Request", Rqstr: "Requestor", Rsn: "Reason", Rspn: "Response",
  Rtr: "Return", Rtrd: "Returned", Schme: "Scheme", Sctr: "Sector", Scty: "Security", Seq: "Sequence",
  Sgntr: "Signature", Sndr: "Sender", Spcfd: "Specified", Splmtry: "Supplementary", Src: "Source", Stmt: "Statement",
  Strd: "Structured", Strt: "Street", Sts: "Status", Sttlm: "Settlement", Summry: "Summary", Svc: "Service",
  Svcr: "Servicer", Sys: "System", Tm: "Time", Tp: "Type", Trf: "Transfer", Trgt: "Target", Ttl: "Total",
  Twn: "Town", Tx: "Transaction", Txs: "Transactions", Txt: "Text", Ultmt: "Ultimate", Undrlyg: "Underlying", Unq: "Unique",
  Updt: "Update", Usr: "User", Ustrd: "Unstructured", Val: "Value", Vld: "Valid", Vldty: "Validity",
  Vrsn: "Version", Xchg: "Exchange", Xpry: "Expiry", Xtnsn: "Extension", Xtrnl: "External", Yr: "Year",
};

/** Adjacent tokens that name one thing (IntrBk is "Interbank", not "Interest Bank"). */
const PAIRS: Record<string, string> = { "Intr Bk": "Interbank" };

const CONNECTORS = new Set(["And", "Of", "Or", "To", "For", "By", "In", "On", "At"]);

/** "FATCARptgDt" -> ["FATCA", "Rptg", "Dt"]; "PrvsInstgAgt1" -> ["Prvs", "Instg", "Agt", "1"]. */
function tokens(tag: string): string[] {
  return tag.replace(/^@/, "").match(/[A-Z]+(?![a-z])|[A-Z][a-z]*|[a-z]+|\d+/g) || [];
}

/** Business name for one XML tag or JSON key: "CreDtTm" -> "Creation Date Time". */
export function businessName(tag: string): string {
  const parts = tokens(String(tag || ""));
  if (!parts.length) return String(tag || "");
  const words: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const pair = PAIRS[`${parts[i]} ${parts[i + 1]}`];
    if (pair) { words.push(pair); i++; continue; }
    const raw = defined(parts[i], "the name part");
    const word = WORDS[raw] || (/^[a-z]/.test(raw) ? raw.charAt(0).toUpperCase() + raw.slice(1) : raw);
    words.push(i > 0 && CONNECTORS.has(word) ? word.toLowerCase() : word);
  }
  return words.join(" ");
}

/**
 * The label to show for a field. A label that is only the tag split apart ("Cre Dt Tm",
 * "CreDtTm") was generated at import and gets the business name; a label that came from
 * the scheme's own documentation (MDR Markdown, JSON Schema title) is kept as it is.
 */
export function fieldBusinessLabel(field: { id?: string; label?: string; xpath?: string }): string {
  const tag = String(field.id || String(field.xpath || "").split("/").filter(Boolean).pop() || "").replace(/^@/, "");
  const label = String(field.label || "");
  const compact = (s: string) => s.replace(/[\s_@-]+/g, "").toLowerCase();
  if (!tag) return label;
  if (!label || compact(label) === compact(tag)) return businessName(tag);
  return label;
}

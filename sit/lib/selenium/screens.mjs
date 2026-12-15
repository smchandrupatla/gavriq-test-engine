export const STATIC_PAGES = [
  { path: "/", title: "Sand Bench", must: ["SAND BENCH", "login", "tenant"] },
  { path: "/help.html", title: "Help", must: ["Help", "GAVRIQ"] },
  { path: "/about.html", title: "About", must: ["GAVRIQ", "Sand Bench"] },
  { path: "/demo.html", title: "N-2 demo", must: ["sben", "demo"] },
  { path: "/not-production.html", title: "Not production", must: ["not production", "Testhub"] },
  { path: "/bring-your-own-xsd.html", title: "BYO XSD", must: ["XSD", "MDR"] },
  { path: "/mask-demo.html", title: "Mask demo", must: ["mask", "tenant"] },
];

export const SCREEN_CONTRACTS = {
  overview: { family: "Overview", texts: ["Overview", "Upload a scheme"], controls: ["New drill run", "Design a rule"] },
  ruleBenchExisting: { family: "Rule Bench", texts: ["Existing rules"], controls: ["Create", "Stage", "Validate", "Export"] },
  ruleBenchCreate: { family: "Rule Bench", texts: ["Create new rule"], fields: ["name", "category"], controls: ["Save", "amount", "country", "field_equals"] },
  ruleBenchStage: { family: "Rule Bench", texts: ["Stage"], controls: ["Stage"] },
  ruleBenchValidate: { family: "Rule Bench", texts: ["Validate"], controls: ["Validate"] },
  ruleBenchExport: { family: "Rule Bench", texts: ["Export"], controls: ["Export"] },
  messageDesigner: { family: "Message Designer", texts: ["Create message definition"], fields: ["name"], controls: ["Save", "Generate"] },
  msgViewSaved: { family: "Message Designer", texts: ["Saved definitions"], controls: ["Open"] },
  msgDataFiles: { family: "Message Designer", texts: ["Saved test data"], controls: ["Download"] },
  msgImportSchema: { family: "Message Designer", texts: ["Import schema", "XSD"], controls: ["Upload"], fields: ["name"] },
  msgExportTemplate: { family: "Message Designer", texts: ["Export message definition"], controls: ["Download"] },
  msgImportDefinition: { family: "Message Designer", texts: ["Import message definition"], fields: ["file"], controls: ["Import"] },
  msgSchemaRegister: { family: "Message Designer", texts: ["Schema register"], controls: ["Imported schemes"] },
  schemeDefinitions: { family: "Message Designer", texts: ["Scheme definitions"], controls: ["Import Scheme", "Download"] },
  msgCreateSchema: { family: "Message Designer", texts: ["Create schema"], controls: ["Generate schema"] },
  msgSchemaCanvas: { family: "Message Designer", texts: ["Schema canvas"], controls: ["Add child", "Generate"] },
  trActive: { family: "Drill runs", texts: ["Active"], controls: ["New drill run"] },
  trAll: { family: "Drill runs", texts: ["All drill runs"], controls: ["New drill run"] },
  trHistory: { family: "Drill runs", texts: ["history"], controls: ["Open"] },
  trNew: { family: "Drill runs", texts: ["New drill run", "channel"], controls: ["File", "API", "MQ", "Kafka", "Send"] },
  dsAll: { family: "Datasets", texts: ["Saved datasets"], controls: ["Create"] },
  dsNew: { family: "Datasets", texts: ["Create new dataset"], fields: ["name"], controls: ["Save"] },
  tcPool: { family: "Drills", texts: ["All drills"], controls: ["New drill"] },
  tcNew: { family: "Drills", texts: ["New drill"], fields: ["name"], controls: ["Save"] },
  testCasesBrowse: { family: "Drills", texts: ["Drills"], controls: ["Run selected", "Select all"] },
  testCasesNew: { family: "Drills", texts: ["New drill"], fields: ["name"], controls: ["Save draft", "Create and close"] },
  tsAll: { family: "Drill sets", texts: ["All drill sets"], controls: ["New drill set"] },
  tsNew: { family: "Drill sets", texts: ["New drill set"], fields: ["name"], controls: ["Save"] },
  schUpcoming: { family: "Schedules", texts: ["Upcoming"], controls: ["New schedule"] },
  schAll: { family: "Schedules", texts: ["All schedules"], controls: ["New schedule"] },
  schNew: { family: "Schedules", texts: ["New schedule"], fields: ["name"], controls: ["Save"] },
  repAll: { family: "Reports", texts: ["All reports"], controls: ["Download"] },
  repRuns: { family: "Reports", texts: ["Drill run reports"], controls: ["Download"] },
  repSuites: { family: "Reports", texts: ["Drill set reports"], controls: ["Download", "JSON"] },
  repCoverage: { family: "Reports", texts: ["Coverage"], controls: ["Download"] },
  repCompliance: { family: "Reports", texts: ["Compliance"], controls: ["Download"] },
  repScheduled: { family: "Reports", texts: ["Scheduled exports"], controls: ["New"] },
  configuration: { family: "Configuration", texts: ["Configuration", "MQ", "Kafka"], controls: ["Test connection", "Save"] },
  configurationEnvironmentDefaults: { family: "Configuration", texts: ["Environment defaults"], controls: ["ON", "OFF"] },
  configurationNotifications: { family: "Configuration", texts: ["Notifications"], controls: ["ON", "OFF"] },
  configurationApiAccess: { family: "Configuration", texts: ["API access"], controls: ["ON", "OFF"] },
  configurationMySessions: { family: "Configuration", texts: ["My sessions"], controls: [] },
  configurationDataRetention: { family: "Configuration", texts: ["Data retention"], controls: ["ON", "OFF"] },
  configurationUserRoles: { family: "Configuration", texts: ["User roles"], controls: ["ON", "OFF"] },
  configurationEventing: { family: "Configuration", texts: ["Eventing"], controls: ["ON", "OFF"] },
  configurationAppConfigs: { family: "Configuration", texts: ["App configs"], controls: ["ON", "OFF"] },
  functionalAccess: { family: "Configuration", texts: ["Functional access"], controls: ["ON", "OFF"] },
  naming: { family: "Configuration", texts: ["Naming"], fields: ["prefix"], controls: ["Save"] },
  externalSystems: { family: "Configuration", texts: ["External systems"], controls: ["Create", "Save"] },
  useCaseTemplates: { family: "Configuration", texts: ["Use-case templates"], controls: ["Download use-case template"] },
  featureIds: { family: "Configuration", texts: ["Feature IDs"], controls: ["Save"] },
  useCaseReview: { family: "Configuration", texts: ["Use-case review"], controls: ["Review all use cases"] },
  applicationEvents: { family: "Configuration", texts: ["Application Events"], controls: ["Filter events"] },
  // Pages that open as standalone documents (app-nav.js DOCUMENTS) or native console pages; texts are the
  // nav label and the page heading, controls are buttons the page itself renders. A family is the sidebar
  // group's own label in apps/web/public/js/sbe-nav.js ("Data feeder", "Test stubs"): the part-00.js stub
  // nav still says "Data Feeders" but is never used once the real console has loaded.
  msgSchemaConverter: { family: "Message Schemes", texts: ["Schema Converter", "Source definition"], controls: ["Inspect fields", "Convert"] },
  dfNew: { family: "Data feeder", texts: ["New feeder", "Save feeder"], controls: ["Save feeder", "Reshuffle"] },
  dfAll: { family: "Data feeder", texts: ["All feeders", "Data feeders"], controls: ["New feeder"] },
  dfCurrentRuns: { family: "Data feeder", texts: ["Current runs", "Monitor feeder runs"], controls: ["Past runs", "Refresh"] },
  dfPastRuns: { family: "Data feeder", texts: ["Past runs", "Review completed"], controls: ["Current runs", "Refresh"] },
  drAll: { family: "Test stubs", texts: ["All stubs", "Test stubs"], controls: ["New stub"] },
  drNew: { family: "Test stubs", texts: ["New stub", "New Data Responder stub"], controls: ["Save stub"] },
  drAudit: { family: "Test stubs", texts: ["Audit", "Data Responder Audit"], controls: ["Apply filters"] },
  configurationListBoxes: { family: "Configuration", texts: ["List boxes"], controls: ["Add item"] },
  configurationImportSchemaLimits: { family: "Configuration", texts: ["Import schema limits"], controls: ["Save configuration"] },
  testCoverage: { family: "Configuration", texts: ["Test coverage"], controls: ["Choose what to show"] },
  connectionsKafka: { family: "Configuration", texts: ["Connections", "Kafka"], controls: ["Test connection", "Send dummy message", "Check broker connectivity"] },
  connectionsMq: { family: "Configuration", texts: ["Connections", "MQ"], controls: ["Test connection", "Send dummy message"] },
  connectionsFtp: { family: "Configuration", texts: ["Connections", "FTP"], controls: ["Test connection", "Send dummy message"] },
  connectionsApi: { family: "Configuration", texts: ["Connections", "API"], controls: ["Test connection", "Send dummy message"] },
  eventCatalog: { family: "Configuration", texts: ["Event Catalog", "Event template"], controls: ["Technical events"] },
};

export function contractFor(pageId) {
  return SCREEN_CONTRACTS[pageId] || { family: pageId, texts: [pageId], controls: [] };
}

// Console screens reached from the menu. The list of screens is the contract table above: the
// menu itself lives in sbe-nav.js and the console, and these four are opened by link, not menu.
const OPENED_BY_LINK = new Set(["tcPool", "tcNew", "functionalAccess", "externalSystems"]);

export function officialPageIds() {
  return Object.keys(SCREEN_CONTRACTS).filter((id) => !OPENED_BY_LINK.has(id));
}

export function officialNavLabels() {
  return [...new Set(Object.values(SCREEN_CONTRACTS).map((c) => c.family))];
}

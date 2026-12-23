import type { EventDefinition } from "./eventCatalog.ts";

// The "open this screen" events and the one builder both kinds of action event are made with. The API route table and the
// audit code each route is recorded under stay in eventActions.ts (security core); nothing here decides what is audited.

const systemFields = ["eventId", "eventCode", "class", "outcome", "occurredAt", "application", "actor", "action", "entity"];

const GUI_ACTIONS = [
  "overview", "ruleBenchExisting", "ruleBenchCreate", "ruleBenchStage", "ruleBenchValidate", "ruleBenchExport", "ruleBenchDetail",
  "messageDesigner", "msgViewSaved", "msgDataFiles", "msgImportSchema", "msgExportTemplate", "msgImportDefinition",
  "trActive", "trAll", "trHistory", "trNew",
  "dsAll", "dsNew", "tcPool", "tcNew", "tsAll", "tsNew",
  "schUpcoming", "schAll", "schNew",
  "repAll", "repRuns", "repSuites", "repCoverage", "repCompliance", "repScheduled",
  "configuration", "configurationAppConfigs", "naming", "externalSystems", "applicationEvents", "help", "about",
  "aiAuthoringReview",
];

export function guiEventCode(page: string) {
  return `gui.open.${page}`;
}

export function def(code: string, klass: "business" | "technical", action: string, entity: string, title: string, when: string): EventDefinition {
  return {
    code,
    class: klass,
    action,
    entity,
    title,
    description: title,
    when,
    precedes: [],
    follows: [],
    mandatory: systemFields,
    optional: ["payload", "custom", "supplementary"],
    sample: { eventCode: code },
  };
}

export function guiActionEvents(): EventDefinition[] {
  return GUI_ACTIONS.map((page) => def(guiEventCode(page), "business", "open", page, `Open ${page}`, `GUI page ${page}`));
}

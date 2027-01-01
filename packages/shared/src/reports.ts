/**
 * What a customer can report. The keys are stored in claims.issue, and the
 * database refuses any other. The founder's email uses the same labels.
 */
export const REPORT_ISSUE_LABEL = {
  bag_count: "The bag count is wrong",
  missing: "Missing item",
  damage: "Damaged item",
  redo: "Needs a redo",
  late: "Late delivery",
  wrong_item: "Wrong item",
  other: "Something else",
} as const;

export type ReportIssue = keyof typeof REPORT_ISSUE_LABEL;

export const isReportIssue = (value: unknown): value is ReportIssue =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(REPORT_ISSUE_LABEL, value);

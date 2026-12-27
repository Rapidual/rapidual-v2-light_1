import { careFlagLabels } from "./care.ts";
import { qrSvg, escapeXml } from "./qr.ts";
import { dueBackWindowLabel } from "./sla.ts";
import type { CareFlags } from "./types.ts";

export interface BagTagInput {
  bagId: string;
  tagId: string;
  orderShortCode: string;
  customerInitials: string;
  seq: number;
  bagCount: number;
  careFlags: CareFlags;
  dueBackAt: string | Date;
}

export function bagTagQrPayload(tagId: string): string {
  return tagId.trim().toUpperCase();
}

export function bagTagSvg(input: BagTagInput): string {
  return qrSvg(bagTagQrPayload(input.tagId), 180);
}

function line(label: string, value: string): string {
  return `<div class="row"><span>${escapeXml(label)}</span><strong>${escapeXml(value)}</strong></div>`;
}

/** 4×6 thermal or letter label. Print from the station; no sample names. */
export function bagTagPrintHtml(input: BagTagInput): string {
  const flags = careFlagLabels(input.careFlags);
  const due = typeof input.dueBackAt === "string" ? new Date(input.dueBackAt) : input.dueBackAt;
  const dueLabel = dueBackWindowLabel(due);
  const nOfM = `${input.seq} of ${input.bagCount}`;
  const flagText = flags.length ? flags.join(" · ") : "Standard care";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <title>Bag tag ${escapeXml(input.tagId)}</title>
  <style>
    @page { size: 4in 6in; margin: 0.18in; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; color: #101828; font-family: ui-sans-serif, system-ui, sans-serif; }
    .label { width: 3.64in; min-height: 5.64in; border: 2px solid #101828; padding: 0.16in; display: flex; flex-direction: column; gap: 0.08in; }
    h1 { margin: 0; font-size: 18px; letter-spacing: 0.04em; }
    .brand { font-size: 11px; text-transform: uppercase; letter-spacing: 0.12em; }
    .qr { display: flex; justify-content: center; padding: 0.06in 0; }
    .tag { font-size: 16px; font-weight: 800; text-align: center; letter-spacing: 0.04em; }
    .row { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; border-top: 1px solid #d9dee7; padding-top: 4px; }
    .flags { font-size: 13px; font-weight: 700; }
    .due { font-size: 12px; }
    @media print { .no-print { display: none; } }
  </style>
</head>
<body>
  <article class="label">
    <div class="brand">Rapidual · WashHQ</div>
    <h1>Bag ${escapeXml(nOfM)}</h1>
    <div class="qr">${bagTagSvg(input)}</div>
    <div class="tag">${escapeXml(input.tagId)}</div>
    ${line("Order", input.orderShortCode)}
    ${line("Customer", input.customerInitials)}
    ${line("Bag", nOfM)}
    <div class="flags">${escapeXml(flagText)}</div>
    <div class="due">Due back ${escapeXml(dueLabel)}</div>
    <div class="due">Bag id ${escapeXml(input.bagId)}</div>
  </article>
</body>
</html>`;
}

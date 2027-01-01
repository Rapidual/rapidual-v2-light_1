/** Whole cents, formatted without binary float error. */
export function formatUsd(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(cents));
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${sign}$${dollars.toLocaleString("en-US")}.${rem.toString().padStart(2, "0")}`;
}

/** VoiceOver money. Whole dollars stay "4 dollars"; leftover cents are spoken too. */
export function spokenDollars(cents: number): string {
  const sign = cents < 0 ? "minus " : "";
  const abs = Math.abs(Math.trunc(cents));
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  const dollarWord = dollars === 1 ? "dollar" : "dollars";
  if (rem === 0) return `${sign}${dollars} ${dollarWord}`;
  const centWord = rem === 1 ? "cent" : "cents";
  return `${sign}${dollars} ${dollarWord} and ${rem} ${centWord}`;
}

export function spokenTipCount(count: number): string {
  return count === 1 ? "1 tip" : `${count} tips`;
}

export function tipsPeriodLabel(period: "today" | "week", cents: number, count: number): string {
  const name = period === "today" ? "Tips today" : "Tips this week";
  return `${name}, ${spokenDollars(cents)}, ${spokenTipCount(count)}`;
}

/** "Tip, Irvine, 2:14 PM, 4 dollars" */
export function tipRowLabel(city: string | null, timeLabel: string, cents: number): string {
  const bits = ["Tip"];
  if (city && city.trim()) bits.push(city.trim());
  if (timeLabel) bits.push(timeLabel);
  bits.push(spokenDollars(cents));
  return bits.join(", ");
}

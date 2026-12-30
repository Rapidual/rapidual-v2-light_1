import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { AccountScreen, type AccountRow } from "@/components/account/AccountScreen";
import { fetchHealth, fetchIncidents, fetchPapers } from "@/staff/data/benefits";

export default function Account() {
  // Each shows once it's on for this driver. Nobody taps through to a screen that isn't open.
  const [on, setOn] = useState({ papers: false, health: false, incidents: false });
  useFocusEffect(useCallback(() => {
    void Promise.all([fetchPapers(), fetchHealth(), fetchIncidents()]).then(([p, h, i]) => setOn((was) => ({ papers: p === null ? was.papers : p !== "old", health: h === null ? was.health : h !== "old" && h.on, incidents: i === null ? was.incidents : i !== "old" && i.on })));
  }, []));
  const rows: AccountRow[] = [
    ...(on.incidents ? [{ icon: "warning", label: "Report an accident", href: "/incident", testID: "drive-incident" } as const] : []),
    ...(on.papers ? [{ icon: "id-card", label: "Your documents", href: "/papers", testID: "drive-papers" } as const] : []),
    ...(on.health ? [{ icon: "medkit", label: "Health stipend", href: "/benefits", testID: "drive-benefits" } as const] : []),
  ];
  return <AccountScreen mode="driver" rows={rows} />;
}

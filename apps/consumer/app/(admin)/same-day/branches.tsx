import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { EmptyState, Screen, Text } from "@rapidual/ui";
import { BranchCard } from "@/admin/sameday/BranchCard";
import { fetchBranches, fetchChains, type AdminBranch, type AdminChain } from "@/admin/sameday/data";
import { LoadState } from "@/components/LoadState";
import { useGoBack } from "@/hooks/useGoBack";
import { Pills } from "@/partner/parts";
import { Header } from "@/sameday/parts";

/** Ops: every branch still to check, the launch ones first. A driver is never sent to one that isn't done. */
export default function Branches() {
  const goBack = useGoBack("/(admin)/same-day/stores");
  const [tab, setTab] = useState("todo");
  const [state, setState] = useState<{ status: "loading" | "error" } | { status: "ready"; chains: AdminChain[]; list: AdminBranch[] }>({ status: "loading" });
  const load = useCallback(async () => {
    const [chains, list] = await Promise.all([fetchChains(), fetchBranches(null)]);
    setState((was) => (chains && list ? { status: "ready", chains, list } : was.status === "ready" ? was : { status: "error" }));
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (state.status !== "ready") return <Screen><Header title="Branches" onBack={goBack} /><LoadState status={state.status} what="the branches" onRetry={() => { setState({ status: "loading" }); void load(); }} testID="branches" /></Screen>;
  const launch = new Set(state.chains.filter((c) => c.launch).map((c) => c.id)), nameOf = (id: string) => state.chains.find((c) => c.id === id)?.name ?? "";
  const mine = state.list.filter((b) => launch.has(b.chainId)), later = state.list.filter((b) => !launch.has(b.chainId));
  const shown = tab === "later" ? later : mine.filter((b) => b.live === (tab === "done"));
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Branches" onBack={goBack} />
      <Text variant="body" className="mb-3" testID="branches-progress">{`${mine.filter((b) => b.live).length} of ${mine.length} launch branches in use`}</Text>
      <Pills label="Show" testID="branches-tab" className="mb-4" options={[{ key: "todo", label: `To check ${mine.filter((b) => !b.live).length}` }, { key: "done", label: "In use" }, { key: "later", label: `Later ${later.length}` }]} selected={tab} onSelect={setTab} />
      {shown.length === 0 ? <EmptyState testID="branches-none" title={state.list.length === 0 ? "No branches yet" : tab === "todo" ? "Every launch branch is checked" : "None yet"} action={{ label: state.list.length === 0 ? "Add them from a file" : "Go back", onPress: goBack }} /> : shown.map((b) => <BranchCard key={b.id} branch={b} name={nameOf(b.chainId)} onChange={load} />)}
    </Screen>
  );
}

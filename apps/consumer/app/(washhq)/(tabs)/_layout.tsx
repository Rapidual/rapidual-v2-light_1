import { AppTabs } from "@/components/AppTabs";

export default function WashHqTabs() {
  return (
    <AppTabs
      tabs={[
        { name: "washhq", title: "Intake", icon: "qr-code" },
        { name: "washhq-account", title: "Account", icon: "person" },
      ]}
    />
  );
}

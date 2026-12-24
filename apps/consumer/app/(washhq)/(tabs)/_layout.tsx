import { StaffTabs } from "@/staff/components/StaffTabs";

export default function WashHqTabs() {
  return (
    <StaffTabs
      tabs={[
        { name: "washhq", title: "Intake", icon: "qr-code" },
        { name: "washhq-account", title: "Account", icon: "person" },
      ]}
    />
  );
}

import { PayPage, type PayCopy } from "@/components/pay/PayPage";
import { useGoBack } from "@/hooks/useGoBack";
import { usePayOn } from "@/staff/data/driverPay";
import { EarningsHeader } from "@/staff/components/earnings/Chrome";

const COPY: PayCopy = {
  heading: "What you've earned",
  empty: "Trips and tips show here once they're finished and paid.",
  footnote: "Pay for scheduled routes isn't shown here. Ask Rapidual about that.",
  needs: "your bank details and Social Security number",
};
const WITH_ROUTES: PayCopy = { ...COPY, empty: "Stops, trips, and tips show here once they're finished.", footnote: "Miles are added when the day ends. The guarantee is worked out every 14 days." };

/** What a driver has earned and been paid. */
export default function DriverPay() {
  const goBack = useGoBack("/(drive)/earnings");
  const on = usePayOn((s) => s.on);
  return <PayPage header={<EarningsHeader title="Pay" onBack={goBack} />} copy={on ? WITH_ROUTES : COPY} source="my_pay" stripe="driver-payouts" />;
}

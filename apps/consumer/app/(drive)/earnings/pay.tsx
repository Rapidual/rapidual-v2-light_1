import { PayPage, type PayCopy } from "@/components/pay/PayPage";
import { useGoBack } from "@/hooks/useGoBack";
import { EarningsHeader } from "@/staff/components/earnings/Chrome";

const COPY: PayCopy = {
  heading: "What you've earned",
  empty: "Trips and tips show here once they're finished and paid.",
  footnote: "Pay for scheduled routes isn't shown here. Ask Rapidual about that.",
  needs: "your bank details and Social Security number",
};

/** What a driver has earned and been paid. */
export default function DriverPay() {
  const goBack = useGoBack("/(drive)/earnings");
  return <PayPage header={<EarningsHeader title="Pay" onBack={goBack} />} copy={COPY} source="my_pay" stripe="driver-payouts" />;
}

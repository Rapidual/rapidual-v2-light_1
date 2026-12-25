import { View } from "react-native";
import { PayPage, type PayCopy } from "@/components/pay/PayPage";
import { ShopHeader } from "@/components/shop/ShopParts";
import { useGoBack } from "@/hooks/useGoBack";

const COPY: PayCopy = {
  heading: "Orders and refunds",
  empty: "Orders show here once the customer has paid.",
  footnote: "Each order is what you sold, after our commission. Sales tax and delivery aren't included.",
  needs: "your bank details and your business's tax ID",
};

/** What a store has sold and been paid. */
export default function StorePay() {
  const goBack = useGoBack("/(partner)/store-account");
  return <PayPage header={<View className="px-5"><ShopHeader title="Pay" onBack={goBack} /></View>} copy={COPY} source="my_sales" stripe="partner-payouts" />;
}

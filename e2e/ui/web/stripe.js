/** Stripe's card sheet, for the UI tests. It pays the fake Stripe with a 4242 card, the way a person tapping Pay would. */
const React = require("react");
// A page can ask its own address. A phone needs the whole one.
const AT = typeof document === "undefined" ? process.env.EXPO_PUBLIC_SUPABASE_URL : "";
let secret = null;
const confirm = async (clientSecret) => {
  const [id] = String(clientSecret).split("_secret_");
  const kind = id.startsWith("seti") ? "setup_intents" : "payment_intents";
  const res = await fetch(`${AT}/fake-stripe/v1/${kind}/${id}/confirm`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "payment_method=pm_card_visa" });
  const said = await res.json();
  return res.ok ? {} : { error: { code: "Failed", message: said.error?.message ?? "Your card was declined." } };
};
module.exports = {
  __esModule: true,
  StripeProvider: ({ children }) => React.createElement(React.Fragment, null, children),
  initPaymentSheet: async (params) => { secret = params.paymentIntentClientSecret ?? params.setupIntentClientSecret ?? null; return secret ? {} : { error: { code: "Failed", message: "No client secret" } }; },
  presentPaymentSheet: () => confirm(secret),
  confirmSetupIntent: (clientSecret) => confirm(clientSecret),
  handleNextAction: async () => ({}),
};

import type { Metadata } from "next";
import { MailingAddress } from "@/components/MailingAddress";
import {
  BAG_CAP_LB,
  CARE_WINDOW_HOURS,
  CLOSED_HOLIDAYS,
  COMPANY_NAME,
  DAMAGE_CAP_USD,
  FREE_CANCEL_MINUTES,
  ON_DEMAND_HOURS,
  PILOT_ZIPS,
  PROHIBITED_ITEMS,
  SAME_DAY,
  SCHEDULED_HOURS,
  SUPPORT_EMAIL,
  SUPPORT_HOURS,
  SUPPORT_MAIL,
  SUPPORT_PHONE,
  SUPPORT_TEL,
  formatUsdFromCents,
  bagQuote,
} from "@/lib/company";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "What you can expect from Rapidual laundry pickup and same-day delivery in Orange County, and what we ask of you.",
};

export default function TermsPage() {
  return (
    <article className="wrap legal" style={{ padding: "36px 0" }}>
      <h1>Terms of Service</h1>
      <p>Last updated December 31, 2026. These terms are between you and {COMPANY_NAME} By making an account or placing an order, you agree to them.</p>

      <h2>What we do</h2>
      <p>
        We pick up your laundry, wash and fold it at WashHQ, and bring it back. On the same trips, we can bring you things from
        local stores the same day. You order in the Rapidual iPhone app, in {PILOT_ZIPS.length} Orange County ZIP codes.
      </p>

      <h2>Your account</h2>
      <p>
        You need to be 18 or older. Give us a real name, phone number, and address, so a driver can find you. Keep your sign-in to yourself.
        You can delete your account in the app at any time.
      </p>

      <h2>Hours</h2>
      <ul>
        <li>Pick up now runs {ON_DEMAND_HOURS}. Closed {CLOSED_HOLIDAYS}.</li>
        <li>Scheduled pickups run {SCHEDULED_HOURS}. There are no Saturday pickups. Friday pickups return Monday.</li>
      </ul>
      <p>Times in the app are our best estimate. Traffic, weather, and a busy day can change them, and the app shows it when they do.</p>

      <h2>Laundry prices</h2>
      <p>Laundry is priced per bag, with scheduled pickup and return included. There is no subscription.</p>
      <ul>
        {[1, 2, 3, 4, 5].map((bags) => {
          const quote = bagQuote(bags);
          return (
            <li key={bags}>
              {bags === 5 ? "5+ bags" : `${bags} ${bags === 1 ? "bag" : "bags"}`}: {formatUsdFromCents(quote.perBagCents)} per bag
              ({formatUsdFromCents(quote.totalCents)} {bags === 5 ? "for 5 bags" : "total"})
            </li>
          );
        })}
      </ul>
      <p>
        Each bag holds up to {BAG_CAP_LB} lb. We save your card when you schedule and charge it after WashHQ counts the bags that went out.
        Pick up now adds a trip fee. You see the whole price before you ask for a driver, and we hold it on your card until the trip is done.
      </p>

      <h2>Canceling</h2>
      <ul>
        <li>A scheduled pickup is free to cancel until a driver has it.</li>
        <li>
          Pick up now is free to cancel until {FREE_CANCEL_MINUTES} minutes after you get a driver. After that there can be a fee, and it goes to
          the driver. The app shows the amount before you confirm.
        </li>
        <li>A store order can be canceled until we start buying it.</li>
        <li>If you turn on weekly pickups, you can skip one, pause, or stop them in the app. Nothing is charged until WashHQ counts your bags.</li>
      </ul>

      <h2>If your laundry isn&apos;t right</h2>
      <p>
        Ask for a free rewash or a full refund within {CARE_WINDOW_HOURS} hours of delivery.
        Lost or damaged items are covered up to ${DAMAGE_CAP_USD} per order.
      </p>

      <h2>What not to send</h2>
      <p>Please keep these out of a Rapidual bag:</p>
      <ul>
        {PROHIBITED_ITEMS.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <p>And check your pockets first.</p>

      <h2>Store orders</h2>
      <ul>
        <li>We buy what you picked at a store near you, and a driver brings it the same day. Order from {SAME_DAY.orderFrom} to {SAME_DAY.cutoff}.</li>
        <li>
          Delivery is {formatUsdFromCents(SAME_DAY.deliveryCents)}, or {formatUsdFromCents(SAME_DAY.withLaundryCents)} when it rides along with your
          laundry. Orders start at {formatUsdFromCents(SAME_DAY.minimumCents)}.
        </li>
        <li>Prices can change at the store. We hold the estimate and a little extra on your card, then charge what the receipt says plus delivery. The rest of the hold goes back.</li>
        <li>If something is out, we may offer a swap. You have {SAME_DAY.answerMinutes} minutes to say yes. If you don&apos;t, we leave it out and you don&apos;t pay for it.</li>
        <li>If something is wrong, missing, or damaged, tell us from the order in the app. If you changed your mind about an item, call us.</li>
        <li>We don&apos;t deliver alcohol, tobacco, prescriptions, hot food, or furniture.</li>
        <li>Unless the app says so, a store isn&apos;t our partner and hasn&apos;t endorsed us. Its name and logo belong to it.</li>
      </ul>

      <h2>Tips</h2>
      <p>Tips are up to you. All of every tip goes to the driver.</p>

      <h2>At your door</h2>
      <p>
        Be reachable, and put bags where the driver can get to them safely. What we bring back can be left where you asked, with a photo.
        Please treat drivers with respect. We can close an account that puts a driver at risk, or that is used for fraud.
      </p>

      <h2>The fine print</h2>
      <p>
        California law governs these terms. Nothing here takes away a right the law gives you. If we change these terms in a way that
        matters, we&apos;ll tell you before it applies to your next order.
      </p>

      <h2>Contact</h2>
      <p>
        <a href={SUPPORT_TEL}>{SUPPORT_PHONE}</a> · <a href={SUPPORT_MAIL}>{SUPPORT_EMAIL}</a> · {SUPPORT_HOURS}<br />
        {COMPANY_NAME}, <MailingAddress />
      </p>
    </article>
  );
}

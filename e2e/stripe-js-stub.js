// Stands in for js.stripe.com on this machine. The same calls the page makes, a plain form where Stripe draws its own, and no network.
// The number typed says how the bank answers, like Stripe's own test cards: 4242 yes, 9995 no money, 3155 the bank asks first.
(() => {
  const KIND = { 4242: "ok", 9995: "declined_funds", "0002": "declined", 3155: "bank" };
  let n = 0, card = "";
  const el = (html) => { const d = document.createElement("div"); d.innerHTML = html; return d.firstElementChild; };
  window.Stripe = Object.assign((key) => {
    if (!/^pk_test_/.test(key)) throw new Error("the stub only does test mode");
    return {
      elements: (made) => {
        window.__tip = { made: { ...made }, updates: [] };
        return {
          update: (o) => window.__tip.updates.push(o.amount), submit: async () => (card.length >= 12 ? {} : { error: { message: "Your card number is incomplete." } }),
          create: () => {
            const heard = {};
            return { on: (what, then) => { heard[what] = then; }, mount: (at) => {
              const row = "border:1px solid #d9dee7;border-radius:12px;padding:12px;font:inherit;width:100%;box-sizing:border-box";
              at.append(el(`<div data-testid="stripe-form" style="display:grid;gap:10px"><label style="font-weight:600">Card number<input data-testid="card" inputmode="numeric" placeholder="1234 1234 1234 1234" style="${row}"></label><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><label style="font-weight:600">Expiration<input value="12 / 34" style="${row}"></label><label style="font-weight:600">Security code<input value="123" style="${row}"></label></div></div>`));
              at.querySelector("[data-testid=card]").addEventListener("input", (e) => { card = e.target.value.replace(/\D/g, ""); heard.change?.(); });
              setTimeout(() => heard.ready?.(), 50);
            } };
          },
        };
      },
      createConfirmationToken: async () => ({ confirmationToken: { id: `ctoken_local_${KIND[card.slice(-4)] ?? "ok"}_${Date.now()}${(n += 1)}` } }),
      handleNextAction: async ({ clientSecret }) => {
        const yes = await new Promise((done) => {
          const box = el('<div role="dialog" aria-label="Bank" style="position:fixed;inset:0;background:rgba(16,24,40,.45);display:grid;place-items:center;z-index:99"><div style="background:#fff;border-radius:18px;padding:24px;width:300px;display:grid;gap:12px"><strong>Your bank</strong><span>Is this you?</span><button data-yes style="padding:14px;border-radius:12px;border:0;background:#1b365d;color:#fff;font:inherit">Yes, it\'s me</button><button data-no style="padding:14px;border-radius:12px;border:0;font:inherit">No</button></div></div>');
          document.body.append(box);
          box.querySelector("[data-yes]").onclick = () => { box.remove(); done(true); }; box.querySelector("[data-no]").onclick = () => { box.remove(); done(false); };
        });
        await fetch(`http://127.0.0.1:24600/fake-stripe/v1/payment_intents/${clientSecret.split("_secret_")[0]}/${yes ? "confirm" : "bank_no"}`, { method: "POST", mode: "no-cors" });
        return yes ? {} : { error: { message: "We couldn't check it's you." } };
      },
      _registerWrapper: () => undefined,
    };
  }, { version: 3 });
})();

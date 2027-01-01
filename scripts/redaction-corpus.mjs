import { redactAlertText } from "../supabase/functions/_shared/alerts.ts";

const cases = [];
const push = (value) => cases.push(value);

push("card 4242424242424242 2026-12-10");
push("card 4242 4242 4242 4242 2026-12-10");
push("card 4242 4242 4242 4242 123");
push("order 12 4242424242424242");
push("amount 500 4242424242424242");
push("4242424242424242 4242424242424242");
push("5 3782 822463 10005");
push("card 4242 4242 4242 4242 12/27");
push("ch_4242424242424242");
push("trace 4242424242424242abc");
push("pos 33.99610 -117.65331");
push("card 3782 822463 10005 declined");
push("card 3782  822463  10005 declined");
push("card 3782.822463.10005 declined");
push("card 4242-4242-4242-4242 declined");
push("card 4242 4242 4242 4242 declined");
push("card 1111 1111 1111 1111 declined");
push("call +44 7911 123456 - 2026-12-10");
push("call +44 20 7946 0958");
push("call +44 7911 123456");
push("call 7145551234 or +17145551234");
push("epoch 1700000000 and 1700000000000");
push("task_test_runner and sk_live_abc");
push("user ada@rapidual.test failed");
push("Authorization Bearer abc.def.ghi");

for (const cp of [0x00a0, 0x202f, 0xfeff, 0x2009, 0x2010, 0x2013, 0x2212]) {
  const sep = String.fromCodePoint(cp);
  push(`card 4242${sep}4242${sep}4242${sep}4242 declined`);
  push(`call +44${sep}7911${sep}123456`);
}

function luhnDigit(body) {
  let sum = 0;
  let alt = true;
  for (let i = body.length - 1; i >= 0; i -= 1) {
    let n = body.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return String((10 - (sum % 10)) % 10);
}

function pan(seed, length, prefix) {
  let body = prefix;
  let state = seed;
  while (body.length < length - 1) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    body += String(state % 10);
  }
  return body + luhnDigit(body);
}

const before = ["", "order 12 ", "amount 500 ", "code 7 ", "id 1234 "];
const after = ["", " 2026-12-10", " 123", " 4521", " 12/27", " 08", " declined"];
for (let i = 0; i < 160; i += 1) {
  const number = pan(i + 11, i % 4 === 0 ? 15 : 16, i % 4 === 0 ? "37" : "4");
  const shown = i % 3 === 0 ? number.replace(/(.{4})(?=.)/g, "$1 ") : number;
  push(`${before[i % before.length]}${shown}${after[i % after.length]}`);
}
for (let i = 0; i < 200; i += 1) {
  push(`ids ${10000 + i} ${20000 + i * 3} ${30000 + i * 7}`);
}
for (let i = 0; i < 80; i += 1) {
  push(`build ${i}.${i + 3}.${i + 11}.${100000 + i * 17}`);
}
for (let i = 0; i < 40; i += 1) {
  push(`pos ${(33 + i / 100).toFixed(5)} -${(117 + i / 80).toFixed(5)}`);
}

const rows = cases.map((input) => ({ input, expected: redactAlertText(input) }));
console.log(JSON.stringify(rows));

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { pounds, readBranches, readHours, readRetailItems } from "./retailCsv.ts";

describe("a retailer's items", () => {
  it("reads our template", () => {
    const { rows, problems } = readRetailItems("sku,name,detail,category,price,url,image,max\nA1,Test mug,12 oz,Kitchen,12.50,https://example.test/a1,a1.png,2");
    expect(problems).toEqual([]);
    expect(rows).toEqual([{ sku: "A1", name: "Test mug", detail: "12 oz", category: "Kitchen", price_cents: 1250, product_url: "https://example.test/a1", max_qty: 2, image: "a1.png", path: "Kitchen", weight_lb: null }]);
  });
  it("reads an affiliate feed, takes the sale price, and leaves out what costs too much", () => {
    const { rows, tooMuch, problems } = readRetailItems('id,title,price,sale_price,link,image_link,product_type\n7,Test lamp,40.00 USD,29.99 USD,https://example.test/7,https://example.test/7.jpg,"Home > Lighting > Lamps"\n8,Test sofa,900.00 USD,,https://example.test/8,,Home');
    expect(problems).toEqual([]);
    expect(tooMuch).toBe(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sku: "7", price_cents: 2999, category: "Lamps", max_qty: 4, image: "https://example.test/7.jpg" });
  });
  it("says what's wrong, by line", () => {
    expect(readRetailItems("name,price\nMug,5").problems[0]?.message).toBe("Add a column called sku and one called url.");
    expect(readRetailItems("sku,name,price,url\n1,Mug,ask,https://a.test/1\n2,Cup,5,http://a.test/2\n3,Pan,5,https://a.test/3\n3,Pot,5,https://a.test/4\n,Lid,5,https://a.test/5").problems).toEqual([
      { line: 2, message: "Mug needs a price, like 12.50." }, { line: 3, message: "Cup needs a link to its page that starts with https://." }, { line: 5, message: "Pot has the same SKU as line 4." }, { line: 6, message: "The SKU is missing." },
    ]);
    expect(readRetailItems("").problems[0]?.message).toBe("This file is empty.");
  });
});

describe("branches", () => {
  it("reads hours", () => {
    expect(["8:00-22:00", "8-22", "7:30 to 24", "closed", "8am-10pm", "22-8", ""].map(readHours)).toEqual([
      { opens: "08:00", closes: "22:00" }, { opens: "08:00", closes: "22:00" }, { opens: "07:30", closes: "23:59" }, null, undefined, undefined, undefined,
    ]);
  });
  it("reads a branch, with or without its place on the map", () => {
    const { rows, problems } = readBranches("retailer,address,city,zip,phone,lat,lng,sun,mon,sat,source,pickup\ntarget,1 Test Way,Irvine,92618,(949) 555-0100,33.65,-117.74,closed,8-22,8-22,https://example.test/s,Front desk\ncvs,2 Test Way,Irvine,92618,,,,9-18,,,,", ["target", "cvs"]);
    expect(problems).toEqual([]);
    expect(rows[0]).toEqual({ chain: "target", line1: "1 Test Way", city: "Irvine", zip: "92618", phone: "9495550100", lat: 33.65, lng: -117.74, placed: null, hours: [{ weekday: 1, opens: "08:00", closes: "22:00" }, { weekday: 6, opens: "08:00", closes: "22:00" }], pickup: "Front desk", source: "https://example.test/s" });
    expect(rows[1]).toMatchObject({ chain: "cvs", lat: null, lng: null, phone: null, hours: [{ weekday: 0, opens: "09:00", closes: "18:00" }] });
  });
  it("won't take a place that's somewhere else, or a retailer we don't carry", () => {
    const say = (row: string) => readBranches(`retailer,address,city,zip,lat,lng,mon\n${row}`, ["target"]).problems[0]?.message;
    expect(say("kmart,1 Test Way,Irvine,92618,,,8-22")).toContain("isn't one of our retailers");
    expect(say("target,1 Test Way,Irvine,92618,40.7,-74,8-22")).toContain("isn't in Southern California");
    expect(say("target,1 Test Way,Irvine,9261,,,8-22")).toContain("5-digit ZIP");
    expect(say("target,1 Test Way,Irvine,92618,,,8am-10pm")).toContain("isn't hours");
  });
  it("reads our own directory, every line, and leaves missing hours for a person", () => {
    const chains = ["target", "cvs", "sephora", "best_buy", "home_depot", "dicks", "walmart", "costco", "kohls", "nordstrom", "nordstrom_rack", "macys", "ulta", "lowes", "harbor_freight", "apple", "rei", "bass_pro", "big_five", "walgreens"];
    const { rows, problems } = readBranches(readFileSync(new URL("../../../docs/same-day/branches.csv", import.meta.url), "utf8"), chains);
    expect(problems).toEqual([]);
    expect(new Set(rows.map((r) => r.chain))).toEqual(new Set(chains));
    expect(rows.length).toBeGreaterThan(80);
    expect(rows.every((r) => r.source && r.pickup)).toBe(true);
    // Each one without hours is on the call list, and nothing came from somebody else's directory.
    const calls = readFileSync(new URL("../../../docs/same-day/branch-hours.md", import.meta.url), "utf8"), phone = (p: string | null) => `(${p?.slice(0, 3)}) ${p?.slice(3, 6)}-${p?.slice(6)}`;
    const asked = rows.filter((r) => r.hours.length < 7);
    expect(asked.filter((r) => !calls.includes(r.line1) || !calls.includes(phone(r.phone))).map((r) => r.line1)).toEqual([]);
    expect(calls.match(/\| \(\d{3}\) /g)?.length).toBe(asked.length);
    expect(rows.filter((r) => /storelocators/.test(r.source ?? ""))).toEqual([]);
    // Every one has its own spot, and how we know it. None sits in the middle of its ZIP.
    expect(rows.filter((r) => r.lat === null || r.placed === null).map((r) => r.line1)).toEqual(["2882 El Camino Real", "14250 Culver Dr"]);
    expect(rows.filter((r) => r.placed === "both").length).toBeGreaterThanOrEqual(60);
    // One center can share a street address. More than three at one point would be a center of something.
    const at = rows.filter((r) => r.lat !== null).map((r) => `${r.lat},${r.lng}`);
    expect(Math.max(...at.map((p) => at.filter((x) => x === p).length))).toBeLessThanOrEqual(3);
  });
});

it("reads weights the way feeds write them", () => {
  expect(["3.5 lb", "56 oz", "2 kg", "900 g", "12", "heavy", ""].map(pounds)).toEqual([3.5, 3.5, 4.41, 1.98, 12, null, null]);
});

it("reads the column names affiliate networks use", () => {
  const { rows, problems } = readRetailItems('merchant_product_id,product_name,merchant_category,search_price,merchant_deep_link,merchant_image_url\nA1,Mug,Home > Kitchen,9.00,https://example.test/a1,https://img.example.test/a1.jpg');
  expect(problems).toEqual([]);
  expect(rows[0]).toMatchObject({ sku: "A1", name: "Mug", category: "Kitchen", path: "Home > Kitchen", price_cents: 900, image: "https://img.example.test/a1.jpg" });
});

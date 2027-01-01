import { persistAddress, isMissingRouteError } from "@/lib/addresses";
import { supabase } from "@/lib/supabase";
import { isLive, currentUserId } from "@/lib/live";
import type { Address } from "@rapidual/shared";

jest.mock("@/lib/live", () => ({
  isLive: jest.fn(),
  currentUserId: jest.fn(),
}));

const address = (zip: string): Address => ({
  id: "local_1",
  label: "Home",
  line1: "1 Pilot St",
  city: "Irvine",
  state: "CA",
  zip,
  lat: 33.6846,
  lng: -117.8265,
  routeId: "missing-route",
  verifiedSource: "mapbox_search",
});

describe("persistAddress", () => {
  beforeEach(() => {
    jest.mocked(isLive).mockResolvedValue(true);
    jest.mocked(currentUserId).mockResolvedValue("user-1");
  });

  it("stores a normalized ZIP and does not drop route_id on a service-area error", async () => {
    const insert = jest.fn();
    const query = {
      insert: (row: unknown) => {
        insert(row);
        return query;
      },
      select: () => query,
      single: jest.fn().mockResolvedValue({
        data: null,
        error: { code: "23514", message: "Address ZIP is outside the pilot service area", details: "" },
      }),
    };
    (supabase.from as jest.Mock).mockReturnValue(query);
    const result = await persistAddress(address("92660-1234"));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("23514");
    expect(result.message).toContain("outside the pilot");
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0]?.[0]).toMatchObject({ zip: "92660", route_id: "missing-route" });
  });

  it("retries only when the route foreign key is missing", async () => {
    const rows: Array<Record<string, unknown>> = [];
    let calls = 0;
    const query = {
      insert: (row: Record<string, unknown>) => {
        rows.push(row);
        return query;
      },
      select: () => query,
      single: jest.fn(() => {
        calls += 1;
        if (calls === 1) {
          return Promise.resolve({
            data: null,
            error: { code: "23503", message: 'insert violates foreign key "addresses_route_id_fkey"', details: "Key (route_id) is not present" },
          });
        }
        return Promise.resolve({ data: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }, error: null });
      }),
    };
    (supabase.from as jest.Mock).mockReturnValue(query);
    const result = await persistAddress(address("92618"));
    expect(result).toEqual({ ok: true, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    expect(rows).toHaveLength(2);
    expect(rows[1]?.route_id).toBeNull();
    expect(isMissingRouteError({ code: "23514", message: "outside" })).toBe(false);
  });
});

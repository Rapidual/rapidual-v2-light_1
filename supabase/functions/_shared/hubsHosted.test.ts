import { describe, expect, it } from "vitest";
import { loadHostedHubs } from "./hubsHosted.ts";

function clientWith(rows: {
  depots?: unknown[];
  multi?: unknown;
  throughput?: unknown;
}) {
  return {
    from(table: string) {
      if (table === "depots") {
        return {
          select: async () => ({ data: rows.depots ?? [], error: null }),
        };
      }
      return {
        select() {
          return {
            eq(_column: string, key: string) {
              return {
                maybeSingle: async () => {
                  if (key === "routing_multi_hub") {
                    return { data: rows.multi === undefined ? null : { value: rows.multi }, error: null };
                  }
                  if (key === "routing_washhq_throughput") {
                    return { data: rows.throughput === undefined ? null : { value: rows.throughput }, error: null };
                  }
                  return { data: null, error: null };
                },
              };
            },
          };
        },
      };
    },
  };
}

describe("loadHostedHubs", () => {
  it("keeps the Irvine placeholder as the only hub when settings are missing", async () => {
    const hosted = await loadHostedHubs(clientWith({
      depots: [{ id: "washhq", name: "WashHQ", lat: 33.6846, lng: -117.851, address_line: "Irvine, CA 92614", is_placeholder: true }],
    }) as never);
    expect(hosted.multiHubEnabled).toBe(false);
    expect(hosted.throughput.enabled).toBe(false);
    expect(hosted.primary.id).toBe("washhq");
    expect(hosted.customerMetrics).toBe("coming_soon");
    expect(hosted.catalog.hubs).toHaveLength(1);
  });

  it("loads a second depot row only when routing_multi_hub is on", async () => {
    const depots = [
      { id: "washhq", lat: 33.6846, lng: -117.851, is_placeholder: true },
      { id: "washhq-coast", lat: 33.6184, lng: -117.9002, is_placeholder: true },
    ];
    const off = await loadHostedHubs(clientWith({ depots, multi: { enabled: false } }) as never);
    expect(off.catalog.hubs.map((hub) => hub.id)).toEqual(["washhq"]);
    const on = await loadHostedHubs(clientWith({ depots, multi: { enabled: true } }) as never);
    expect(on.multiHubEnabled).toBe(true);
    expect(on.catalog.hubs.map((hub) => hub.id)).toEqual(["washhq", "washhq-coast"]);
  });
});

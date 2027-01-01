import { describe, expect, it } from "vitest";
import {
  notificationResponseId,
  readNotificationUrl,
  resolveNotificationUrl,
} from "./pushRoutes.ts";

const ORDER = "d3111111-1111-4111-8111-111111111111";
const STOP = "e3111111-1111-4111-8111-111111111111";

function response(url: unknown, identifier = "tap-1") {
  return { notification: { request: { identifier, content: { data: { url } } } } };
}

describe("resolveNotificationUrl", () => {
  it("opens a customer order and a driver stop", () => {
    expect(resolveNotificationUrl(`/orders/${ORDER}`)).toBe(`/orders/${ORDER}`);
    expect(resolveNotificationUrl(`/track?id=${ORDER}`)).toBe(`/track?id=${ORDER}`);
    expect(resolveNotificationUrl(`/stop/${STOP}`)).toBe(`/stop/${STOP}`);
    expect(resolveNotificationUrl(`/stops/${STOP}`)).toBe(`/stops/${STOP}`);
    expect(resolveNotificationUrl(`/(app)/stop/${STOP}`)).toBe(`/stop/${STOP}`);
  });

  it("ignores unknown routes and anything that is not an in-app path", () => {
    expect(resolveNotificationUrl("/orders/not-a-uuid")).toBeNull();
    expect(resolveNotificationUrl("/admin")).toBeNull();
    expect(resolveNotificationUrl("/chat")).toBeNull();
    expect(resolveNotificationUrl("https://example.com/orders/" + ORDER)).toBeNull();
    expect(resolveNotificationUrl("//example.com/stop/" + STOP)).toBeNull();
    expect(resolveNotificationUrl("/stop/" + STOP + "/../dispatch")).toBeNull();
    expect(resolveNotificationUrl(`/track?id=${ORDER}&next=https://evil.test`)).toBeNull();
    expect(resolveNotificationUrl(null)).toBeNull();
    expect(resolveNotificationUrl("/washhq/" + ORDER)).toBe(`/washhq/${ORDER}`);
  });
});

describe("notification response", () => {
  it("reads data.url and the response id", () => {
    const tap = response(`/orders/${ORDER}`);
    expect(readNotificationUrl(tap)).toBe(`/orders/${ORDER}`);
    expect(notificationResponseId(tap)).toBe("tap-1");
    expect(readNotificationUrl({})).toBeNull();
    const button = (actionIdentifier: string) => ({ actionIdentifier, notification: { request: { content: { data: { url: `/orders/${ORDER}`, actions: { rate: `/rate/${ORDER}` } } } } } });
    expect(readNotificationUrl(button("rate"))).toBe(`/rate/${ORDER}`);
    expect(readNotificationUrl(button("expo.modules.notifications.actions.DEFAULT"))).toBe(`/orders/${ORDER}`);
    expect(readNotificationUrl(button("toString"))).toBe(`/orders/${ORDER}`);
    expect(notificationResponseId({ notification: { request: {} } })).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import {
  CONSUMER_PUSH_ROUTES,
  DRIVER_PUSH_ROUTES,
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
    expect(resolveNotificationUrl(`/orders/${ORDER}`, CONSUMER_PUSH_ROUTES)).toBe(`/orders/${ORDER}`);
    expect(resolveNotificationUrl(`/track?id=${ORDER}`, CONSUMER_PUSH_ROUTES)).toBe(`/track?id=${ORDER}`);
    expect(resolveNotificationUrl(`/stop/${STOP}`, DRIVER_PUSH_ROUTES)).toBe(`/stop/${STOP}`);
    expect(resolveNotificationUrl(`/stops/${STOP}`, DRIVER_PUSH_ROUTES)).toBe(`/stops/${STOP}`);
    expect(resolveNotificationUrl(`/(app)/stop/${STOP}`, DRIVER_PUSH_ROUTES)).toBe(`/(app)/stop/${STOP}`);
  });

  it("ignores unknown routes and anything that is not an in-app path", () => {
    expect(resolveNotificationUrl("/orders/not-a-uuid", CONSUMER_PUSH_ROUTES)).toBeNull();
    expect(resolveNotificationUrl("/admin", CONSUMER_PUSH_ROUTES)).toBeNull();
    expect(resolveNotificationUrl("/stops/" + STOP, CONSUMER_PUSH_ROUTES)).toBeNull();
    expect(resolveNotificationUrl("https://example.com/orders/" + ORDER, CONSUMER_PUSH_ROUTES)).toBeNull();
    expect(resolveNotificationUrl("//example.com/stop/" + STOP, DRIVER_PUSH_ROUTES)).toBeNull();
    expect(resolveNotificationUrl("/stop/" + STOP + "/../dispatch", DRIVER_PUSH_ROUTES)).toBeNull();
    expect(resolveNotificationUrl(`/track?id=${ORDER}&next=https://evil.test`, CONSUMER_PUSH_ROUTES)).toBeNull();
    expect(resolveNotificationUrl(null, CONSUMER_PUSH_ROUTES)).toBeNull();
    expect(resolveNotificationUrl("/washhq/" + ORDER, DRIVER_PUSH_ROUTES)).toBe(`/washhq/${ORDER}`);
  });
});

describe("notification response", () => {
  it("reads data.url and the response id", () => {
    const tap = response(`/orders/${ORDER}`);
    expect(readNotificationUrl(tap)).toBe(`/orders/${ORDER}`);
    expect(notificationResponseId(tap)).toBe("tap-1");
    expect(readNotificationUrl({})).toBeNull();
    expect(notificationResponseId({ notification: { request: {} } })).toBeNull();
  });
});

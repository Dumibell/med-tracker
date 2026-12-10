import { notificationTarget } from "./notifications";
import { getTodayDate, addDays, formatDate } from "./utils/time";

// notificationTarget이 읽는 최소 형태의 알림 응답만 흉내낸다.
function response(data: unknown): any {
  return { notification: { request: { content: { data } } } };
}

describe("notificationTarget", () => {
  const today = getTodayDate();

  it("routes today's reminder to the main slot", () => {
    expect(
      notificationTarget(response({ slotId: "s1", date: today }), today),
    ).toEqual({ kind: "today", slotId: "s1" });
  });

  it("routes a past reminder to that day's calendar", () => {
    const past = formatDate(addDays(new Date(), -2));
    expect(
      notificationTarget(response({ slotId: "s1", date: past }), today),
    ).toEqual({
      kind: "past",
      date: past,
      slotId: "s1",
    });
  });

  it("returns null when the payload is missing or incomplete", () => {
    expect(notificationTarget(null, today)).toBeNull();
    expect(notificationTarget(response(undefined), today)).toBeNull();
    expect(notificationTarget(response({}), today)).toBeNull();
    expect(notificationTarget(response({ slotId: "s1" }), today)).toBeNull();
    expect(
      notificationTarget(response({ date: getTodayDate() }), today),
    ).toBeNull();
  });
});

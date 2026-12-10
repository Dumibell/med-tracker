import {
  sortSlotsByTime,
  slotsForDate,
  pickActiveSlot,
  calculateStreak,
  timeToMinutes,
  getCalendarColorBucket,
  getIconForTime,
  addDays,
  formatDate,
  getDoseDay,
  doseTimeToDate,
  reminderMinutes,
} from "./time";
import type { DoseSlot, DoseLog } from "../types";

const iso = (date: string) => `${date}T09:00:00.000Z`;

function slot(id: string, time: string, createdAt = "2026-06-01"): DoseSlot {
  return {
    id,
    name: id,
    time,
    createdAt: iso(createdAt),
    updatedAt: iso(createdAt),
  };
}

function log(date: string, takenIds: string[]): DoseLog {
  return {
    date,
    entries: Object.fromEntries(
      takenIds.map((id) => [id, { taken: true, at: iso(date) }]),
    ),
    updatedAt: iso(date),
  };
}

describe("timeToMinutes", () => {
  it("converts HH:MM to minutes since midnight", () => {
    expect(timeToMinutes("00:00")).toBe(0);
    expect(timeToMinutes("08:30")).toBe(510);
    expect(timeToMinutes("23:59")).toBe(1439);
  });
});

describe("getIconForTime", () => {
  it("maps the start hour to a time-of-day icon", () => {
    expect(getIconForTime("07:00")).toBe("sunrise");
    expect(getIconForTime("12:00")).toBe("sun");
    expect(getIconForTime("18:00")).toBe("sunset");
    expect(getIconForTime("23:00")).toBe("moon");
  });
});

describe("getCalendarColorBucket", () => {
  it("buckets by completion ratio", () => {
    expect(getCalendarColorBucket(0, 3)).toBe("empty");
    expect(getCalendarColorBucket(1, 3)).toBe("light");
    expect(getCalendarColorBucket(2, 3)).toBe("medium");
    expect(getCalendarColorBucket(3, 3)).toBe("full");
  });

  it("is empty when there is nothing due", () => {
    expect(getCalendarColorBucket(0, 0)).toBe("empty");
  });
});

describe("addDays", () => {
  it("adds days across a month boundary", () => {
    expect(formatDate(addDays(new Date("2026-07-30T00:00:00"), 3))).toBe(
      "2026-08-02",
    );
  });
});

describe("sortSlotsByTime", () => {
  it("orders by time, then createdAt", () => {
    const noon = slot("noon", "12:00");
    const laterAdded = slot("later", "08:00", "2026-06-05");
    const earlierAdded = slot("earlier", "08:00", "2026-06-01");

    const result = sortSlotsByTime([noon, laterAdded, earlierAdded]);

    // 같은 08:00 두 슬롯은 추가 순서(createdAt)로, 점심은 시각이 늦어 뒤로.
    expect(result.map((s) => s.id)).toEqual(["earlier", "later", "noon"]);
  });

  it("is stable regardless of input order", () => {
    const a = slot("a", "08:00", "2026-06-01");
    const b = slot("b", "08:00", "2026-06-05");
    expect(sortSlotsByTime([b, a]).map((s) => s.id)).toEqual(["a", "b"]);
    expect(sortSlotsByTime([a, b]).map((s) => s.id)).toEqual(["a", "b"]);
  });
});

describe("slotsForDate", () => {
  it("excludes slots created after the date", () => {
    const existing = slot("old", "08:00", "2026-06-01");
    const added = slot("new", "20:00", "2026-07-15");

    expect(
      slotsForDate([existing, added], "2026-07-10").map((s) => s.id),
    ).toEqual(["old"]);
    expect(
      slotsForDate([existing, added], "2026-07-20").map((s) => s.id),
    ).toEqual(["old", "new"]);
  });

  it("excludes soft-deleted slots", () => {
    const deleted: DoseSlot = {
      ...slot("x", "08:00"),
      deletedAt: iso("2026-07-01"),
    };
    expect(slotsForDate([deleted], "2026-07-10")).toEqual([]);
  });
});

describe("pickActiveSlot", () => {
  const morning = slot("morning", "07:00");
  const evening = slot("evening", "18:00");
  const bedtime = slot("bedtime", "22:00");
  const slots = [bedtime, morning, evening];
  const at = (time: string) => new Date(`2026-07-15T${time}:00`);
  const none = () => false;
  const taken =
    (...ids: string[]) =>
    (id: string) =>
      ids.includes(id);

  it("keeps a slot current until the next slot's time", () => {
    expect(pickActiveSlot(slots, none, at("07:00"))?.id).toBe("morning");
    expect(pickActiveSlot(slots, none, at("15:00"))?.id).toBe("morning");
    expect(pickActiveSlot(slots, none, at("18:00"))?.id).toBe("evening");
  });

  it("carries the last slot past midnight", () => {
    expect(pickActiveSlot(slots, none, at("01:00"))?.id).toBe("bedtime");
    expect(pickActiveSlot(slots, none, at("05:59"))?.id).toBe("bedtime");
  });

  it("shows the first slot from an hour before its time", () => {
    expect(pickActiveSlot(slots, none, at("06:00"))?.id).toBe("morning");
    expect(pickActiveSlot(slots, none, at("06:30"))?.id).toBe("morning");
  });

  it("moves to the next slot early once the current one is taken", () => {
    expect(pickActiveSlot(slots, taken("morning"), at("17:10"))?.id).toBe(
      "evening",
    );
    // 1시간보다 멀면 아직 아침이다.
    expect(pickActiveSlot(slots, taken("morning"), at("16:30"))?.id).toBe(
      "morning",
    );
  });

  it("keeps an untaken slot even when the next one is near", () => {
    expect(pickActiveSlot(slots, none, at("17:30"))?.id).toBe("morning");
  });

  it("returns null for an empty list", () => {
    expect(pickActiveSlot([])).toBeNull();
  });
});

describe("getDoseDay", () => {
  const slots = [slot("morning", "07:00"), slot("bedtime", "22:00")];

  it("starts the dose day an hour before the first slot", () => {
    expect(getDoseDay(slots, new Date("2026-07-15T05:59:00"))).toBe(
      "2026-07-14",
    );
    expect(getDoseDay(slots, new Date("2026-07-15T06:00:00"))).toBe(
      "2026-07-15",
    );
  });

  it("starts at midnight when the first slot is just after it", () => {
    expect(
      getDoseDay([slot("early", "00:30")], new Date("2026-07-15T00:10:00")),
    ).toBe("2026-07-15");
  });
});

describe("doseTimeToDate", () => {
  const slots = [slot("morning", "07:00"), slot("bedtime", "22:00")];

  it("places times before the dose day start on the next calendar day", () => {
    const at = doseTimeToDate("2026-07-14", "00:30", slots);
    expect(formatDate(at)).toBe("2026-07-15");
    expect(at.getHours()).toBe(0);
    expect(at.getMinutes()).toBe(30);
  });

  it("keeps other times on the dose day", () => {
    const at = doseTimeToDate("2026-07-14", "22:15", slots);
    expect(formatDate(at)).toBe("2026-07-14");
    expect(at.getHours()).toBe(22);
  });
});

describe("reminderMinutes", () => {
  const morning = slot("morning", "07:00");
  const noon = slot("noon", "07:30");
  const bedtime = slot("bedtime", "23:30");

  it("fires an hour after the slot time", () => {
    expect(reminderMinutes(morning, [morning, bedtime])).toBe(8 * 60);
  });

  it("fires at the next slot's time when that comes first", () => {
    expect(reminderMinutes(morning, [morning, noon])).toBe(7 * 60 + 30);
  });

  it("lets the last slot's reminder run past midnight", () => {
    expect(reminderMinutes(bedtime, [morning, bedtime])).toBe(24 * 60 + 30);
  });
});

describe("calculateStreak", () => {
  const slots = [slot("m", "08:00"), slot("e", "18:00")];

  it("counts consecutive days where every due slot was taken", () => {
    const logs = [
      log("2026-07-13", ["m", "e"]),
      log("2026-07-14", ["m", "e"]),
      log("2026-07-15", ["m", "e"]),
    ];
    expect(calculateStreak(logs, slots, "2026-07-15")).toBe(3);
  });

  it("breaks the streak on an incomplete day", () => {
    const logs = [
      log("2026-07-13", ["m", "e"]),
      log("2026-07-14", ["m"]), // 저녁 안 먹음
      log("2026-07-15", ["m", "e"]),
    ];
    // 오늘(15)만 완료, 14는 미완 → streak 1
    expect(calculateStreak(logs, slots, "2026-07-15")).toBe(1);
  });

  it("does not judge the past with slots created later", () => {
    const withNewSlot = [
      slot("m", "08:00", "2026-06-01"),
      slot("new", "20:00", "2026-07-15"), // 오늘 추가된 슬롯
    ];
    const logs = [
      log("2026-07-13", ["m"]), // 그날엔 m만 있었으니 m만 먹으면 완료
      log("2026-07-14", ["m"]),
      log("2026-07-15", ["m", "new"]),
    ];
    // new가 생기기 전 날들이 "덜 챙긴 날"로 물들지 않아야 한다 → 3일 연속
    expect(calculateStreak(logs, withNewSlot, "2026-07-15")).toBe(3);
  });
});

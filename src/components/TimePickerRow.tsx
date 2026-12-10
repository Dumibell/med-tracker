import { useState } from "react";
import { Text, TouchableOpacity, StyleSheet } from "react-native";
import { useColors } from "../hooks";
import { t } from "../i18n";
import { formatClockTime } from "../utils/time";
import { TimeSheet } from "./TimeSheet";

type Props = {
  time: string;
  onChange: (time: string) => void;
};

/** 시간대의 시각 하나. 이름 옆의 글자를 눌러 시간 휠로 바꾼다. */
export function TimePickerRow({ time, onChange }: Props) {
  const colors = useColors();
  const [editing, setEditing] = useState(false);

  return (
    <>
      <TouchableOpacity
        style={[styles.timeButton, { backgroundColor: colors.unchecked }]}
        onPress={() => setEditing(true)}
        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
        accessibilityRole="button"
      >
        <Text style={[styles.timeText, { color: colors.text }]}>
          {formatClockTime(time)}
        </Text>
      </TouchableOpacity>

      <TimeSheet
        visible={editing}
        title={t("timeSheet.time")}
        initialTime={time}
        onConfirm={(next) => {
          onChange(next);
          setEditing(false);
        }}
        onCancel={() => setEditing(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  // iOS 시간 선택(compact)과 같은 테두리 없는 회색 알약 — "눌러서 시각을 바꾸는
  // 곳"으로 익숙한 모양이다. 줄마다 글자 길이가 달라도 같은 폭이라 열이 맞는다.
  timeButton: {
    flexShrink: 0,
    minWidth: 96,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: "center",
  },
  timeText: {
    fontSize: 16,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
});

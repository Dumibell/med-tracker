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
        style={styles.timeButton}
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
  // 줄마다 시각 글자 길이가 달라도("7:00 AM" / "10:00 PM") 오른쪽 끝이 맞게.
  timeButton: {
    flexShrink: 0,
    minWidth: 88,
    paddingVertical: 8,
    paddingLeft: 8,
    alignItems: "flex-end",
  },
  timeText: {
    fontSize: 16,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
});

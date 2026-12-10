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

/** 시간대의 시각 하나. 눌러서 시간 휠로 바꾼다. */
export function TimePickerRow({ time, onChange }: Props) {
  const colors = useColors();
  const [editing, setEditing] = useState(false);

  return (
    <>
      <TouchableOpacity
        style={[
          styles.timeButton,
          { borderColor: colors.border, backgroundColor: colors.surface },
        ]}
        onPress={() => setEditing(true)}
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
  timeButton: {
    alignSelf: "flex-start",
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: "center",
  },
  timeText: {
    fontSize: 15,
    fontWeight: "500",
  },
});

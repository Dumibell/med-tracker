import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Animated,
  Easing,
  Alert,
  PanResponder,
  useColorScheme,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import Svg, { Circle } from "react-native-svg";
import * as Haptics from "expo-haptics";
import {
  useSlots,
  useTodayLog,
  useStreak,
  useColors,
  useAppResume,
} from "../src/hooks";
import { AppIconBadge, LogoSymbol, TimeSheet } from "../src/components";
import {
  requestNotificationPermission,
  reconcileReminders,
} from "../src/notifications";
import { t } from "../src/i18n";
import type { DoseSlot } from "../src/types";
import {
  pickActiveSlot,
  sortSlotsByTime,
  formatTimeDisplay,
  formatRelativeTime,
  getTodayDate,
  doseTimeToDate,
  dateToClock,
} from "../src/utils/time";

const CIRCLE_SIZE = 180;
const RING_STROKE_WIDTH = 4;
const RING_RADIUS = (CIRCLE_SIZE - RING_STROKE_WIDTH) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

// 스와이프 피드백. 드래그 중엔 원이 손가락 이동의 이 비율만큼만 따라오고(고무줄),
// 슬롯이 넘어가면 새 원이 이만큼 떨어진 자리에서 미끄러져 들어온다.
const SWIPE_FOLLOW = 0.35;
const SWIPE_ENTER = 48;

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export default function MainScreen() {
  const router = useRouter();
  const { slot: slotParam } = useLocalSearchParams<{ slot?: string }>();
  const colors = useColors();
  const isLight = useColorScheme() !== "dark";
  const { slots, loading: slotsLoading, refreshSlots } = useSlots();
  const {
    date: doseDay,
    log,
    loading: logLoading,
    toggleDose,
    updateDoseTime,
    completedCount,
    refreshLog,
  } = useTodayLog(slots);
  // 지금 차례는 체크 여부로도 갈린다(이미 먹었으면 다음 시간대를 미리 보여준다).
  const pickActive = useCallback(
    () => pickActiveSlot(slots, (id) => log?.entries[id]?.taken ?? false),
    [slots, log],
  );
  const { streak } = useStreak(slots);

  const [selectedSlot, setSelectedSlot] = useState<DoseSlot | null>(null);
  const [scaleAnim] = useState(new Animated.Value(1));
  const [sweepAnim] = useState(new Animated.Value(0));
  const [flashAnim] = useState(new Animated.Value(0));
  const [slideAnim] = useState(new Animated.Value(0));
  const [timeEditVisible, setTimeEditVisible] = useState(false);
  // "먹은 지 얼마나 됐지"의 기준 시각. 백그라운드에 있는 동안은 렌더가 없으니
  // 재개할 때 다시 찍어줘야 "10분 전"이 몇 시간째 굳어 있지 않는다.
  const [now, setNow] = useState(() => new Date());

  const sortedSlots = useMemo(() => sortSlotsByTime(slots), [slots]);
  const currentIndex = selectedSlot
    ? sortedSlots.findIndex((s) => s.id === selectedSlot.id)
    : -1;

  const selectByIndex = useCallback(
    (i: number) => {
      if (i < 0 || i >= sortedSlots.length) return;
      setSelectedSlot(sortedSlots[i]);
    },
    [sortedSlots],
  );

  // PanResponder reads the latest index/handler through a ref so the gesture
  // created once still moves relative to the current slot.
  const swipeState = useRef({ currentIndex, selectByIndex, count: 0 });
  swipeState.current = {
    currentIndex,
    selectByIndex,
    count: sortedSlots.length,
  };
  const panResponder = useRef(
    PanResponder.create({
      // Only claim the gesture on a clear horizontal drag — taps still reach
      // the circle's TouchableOpacity for check/uncheck.
      onMoveShouldSetPanResponder: (_, g) =>
        Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy),
      // 드래그하는 동안 원이 손가락을 감쇠해 따라온다 — 끌려오되 저항이 있는 느낌.
      onPanResponderMove: (_, g) => {
        slideAnim.setValue(g.dx * SWIPE_FOLLOW);
      },
      onPanResponderRelease: (_, g) => {
        const { currentIndex, selectByIndex, count } = swipeState.current;
        let enter = 0;
        if (g.dx < -40 && currentIndex < count - 1) {
          selectByIndex(currentIndex + 1);
          enter = SWIPE_ENTER; // 다음 슬롯이 오른쪽에서 미끄러져 들어온다
        } else if (g.dx > 40 && currentIndex > 0) {
          selectByIndex(currentIndex - 1);
          enter = -SWIPE_ENTER; // 이전 슬롯은 왼쪽에서
        }
        // 넘어갔으면 새 슬롯을 진입 지점에서, 아니면 끌려온 자리에서 제자리로 튕겨 정착.
        if (enter !== 0) slideAnim.setValue(enter);
        Animated.spring(slideAnim, {
          toValue: 0,
          friction: 7,
          tension: 80,
          useNativeDriver: true,
        }).start();
      },
    }),
  ).current;

  // 마지막으로 "시간이 골라준" 슬롯. 사용자가 스와이프로 옮겨간 슬롯과
  // 구분하기 위해 따로 기억한다 (아래 재개 처리에서 쓴다).
  const autoPicked = useRef<string | null>(null);

  // Auto-select active slot on load. 알림으로 특정 슬롯을 보러 왔으면(slotParam)
  // 그 처리에 양보한다 — 여기서 현재 시각 슬롯을 먼저 깔면 알림 슬롯이 잠깐
  // 깜빡였다 바뀐다.
  // 로그를 기다리는 건 "이미 먹었으면 다음 시간대"를 판단하려면 체크 여부가 필요해서다.
  useEffect(() => {
    if (slotParam || logLoading) return;
    if (slots.length > 0 && !selectedSlot) {
      const active = pickActive();
      autoPicked.current = active?.id ?? null;
      setSelectedSlot(active);
    }
  }, [slots, selectedSlot, slotParam, logLoading, pickActive]);

  // 알림을 눌러 들어왔으면(params.slot) 그 시간대를 선택한다 — 현재 시각이 고른
  // 슬롯보다 우선. 한 번만 반영하고, 이후 사용자가 스와이프로 옮긴 걸 되돌리지
  // 않도록 처리한 값을 ref로 기억한다.
  const handledSlotParam = useRef<string | null>(null);
  useEffect(() => {
    if (!slotParam || handledSlotParam.current === slotParam) return;
    const target = sortedSlots.find((s) => s.id === slotParam);
    if (target) {
      setSelectedSlot(target);
      autoPicked.current = target.id;
      handledSlotParam.current = slotParam;
    }
  }, [slotParam, sortedSlots]);

  // 어떤 슬롯을 보여줄지는 "지금"이 정하는데, 백그라운드에 있는 동안 시간은
  // 흘러도 화면은 그대로 멈춰 있다. 돌아왔을 때 다시 고른다: 시간이 다른
  // 슬롯으로 넘어갔으면 따라가고(즉답성), 그대로면 사용자가 직접 스와이프해
  // 둔 슬롯을 함부로 빼앗지 않는다.
  //
  // 단, 알림을 눌러 특정 슬롯을 보러 온 상태(slotParam)면 시간 따라가기를 하지
  // 않는다 — 이게 없으면 점심 알림으로 들어와도 복귀 처리가 현재 시각(저녁)으로
  // 끌고 가, 정작 그 알림의 슬롯을 못 보게 된다.
  useAppResume(
    useCallback(() => {
      setNow(new Date());
      refreshSlots();

      if (slotParam) return;

      const active = pickActive();
      if (active && active.id !== autoPicked.current) {
        autoPicked.current = active.id;
        setSelectedSlot(active);
      }
    }, [pickActive, refreshSlots, slotParam]),
  );

  // Keep the selected slot pointing at the *latest* object whenever slots
  // refresh (e.g. returning from settings with a renamed slot). Without this
  // the title keeps rendering the stale snapshot's name.
  useEffect(() => {
    setSelectedSlot((prev) => {
      if (!prev) return prev;
      const fresh = slots.find((s) => s.id === prev.id);
      return fresh ?? pickActive();
    });
  }, [slots]);

  // Snap the ring to the right state when switching slots (no sweep here —
  // the sweep is reserved for the actual check/uncheck tap).
  useEffect(() => {
    if (!selectedSlot) return;
    const taken = log?.entries[selectedSlot.id]?.taken ?? false;
    sweepAnim.setValue(taken ? 1 : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSlot?.id]);

  // Refresh data whenever this screen regains focus (e.g. returning from settings)
  useFocusEffect(
    useCallback(() => {
      refreshSlots();
      refreshLog();
    }, [refreshSlots, refreshLog]),
  );

  // Keep "아직 체크 안 됐어요" reminders in sync with today's log
  useEffect(() => {
    if (slotsLoading) return;
    requestNotificationPermission().then((granted) => {
      if (granted) reconcileReminders(slots, log);
    });
  }, [slots, log, slotsLoading]);

  const performUncheck = useCallback(async () => {
    if (!selectedSlot) return;

    // Uncheck: plain correction, no fanfare
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    Animated.sequence([
      Animated.timing(scaleAnim, {
        toValue: 0.94,
        duration: 100,
        useNativeDriver: true,
      }),
      Animated.timing(scaleAnim, {
        toValue: 1,
        duration: 100,
        useNativeDriver: true,
      }),
    ]).start();

    // Ring just disappears — no reverse sweep, this is a plain correction
    Animated.timing(sweepAnim, {
      toValue: 0,
      duration: 120,
      easing: Easing.linear,
      useNativeDriver: false,
    }).start();

    await toggleDose(selectedSlot.id);
  }, [selectedSlot, toggleDose, scaleAnim, sweepAnim]);

  const handleCircleTap = useCallback(async () => {
    if (!selectedSlot) return;

    const currentEntry = log?.entries[selectedSlot.id];
    const willCheck = !(currentEntry?.taken ?? false);

    if (willCheck) {
      // Check: crisp and rewarding — success haptic, overshoot pop,
      // border sweeps around once, then a quick flash when it lands
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

      Animated.sequence([
        Animated.timing(scaleAnim, {
          toValue: 0.9,
          duration: 90,
          useNativeDriver: true,
        }),
        Animated.spring(scaleAnim, {
          toValue: 1,
          friction: 4,
          tension: 140,
          useNativeDriver: true,
        }),
      ]).start();

      sweepAnim.setValue(0);
      Animated.timing(sweepAnim, {
        toValue: 1,
        duration: 280,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start(() => {
        flashAnim.setValue(0);
        Animated.sequence([
          Animated.timing(flashAnim, {
            toValue: 1,
            duration: 90,
            useNativeDriver: true,
          }),
          Animated.timing(flashAnim, {
            toValue: 0,
            duration: 160,
            useNativeDriver: true,
          }),
        ]).start();
      });

      await toggleDose(selectedSlot.id);
      return;
    }

    // Uncheck is a correction to a real record — confirm before undoing it
    Alert.alert(
      t("main.uncheck.title"),
      currentEntry?.at
        ? t("main.uncheck.bodyWithTime", {
            time: formatTimeDisplay(currentEntry.at),
          })
        : t("main.uncheck.body"),
      [
        { text: t("main.uncheck.keep"), style: "cancel" },
        {
          text: t("main.uncheck.undo"),
          style: "destructive",
          onPress: performUncheck,
        },
      ],
    );
  }, [
    selectedSlot,
    toggleDose,
    scaleAnim,
    sweepAnim,
    flashAnim,
    log,
    performUncheck,
  ]);

  const handleTimeEditConfirm = useCallback(
    async (time: string) => {
      setTimeEditVisible(false);
      if (!selectedSlot) return;

      const at = doseTimeToDate(doseDay, time, slots);
      await updateDoseTime(selectedSlot.id, at.toISOString());
    },
    [selectedSlot, updateDoseTime, doseDay, slots],
  );

  const isSlotCompleted = (slotId: string) => {
    return log?.entries[slotId]?.taken ?? false;
  };

  const selectedEntry = selectedSlot ? log?.entries[selectedSlot.id] : null;
  const isSelectedCompleted = selectedEntry?.taken ?? false;

  if (slotsLoading) {
    return (
      <SafeAreaView
        style={[styles.container, { backgroundColor: colors.background }]}
      >
        <View style={styles.loadingContainer}>
          <Text style={{ color: colors.textSecondary }}>
            {t("common.loading")}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
    >
      {/* 콘텐츠가 화면에 다 들어가면 세로로 튀지 않게 한다 — 기본 바운스가
          원을 좌우로 스와이프할 때 위아래로 딸려 움직여 제스처를 방해했다.
          콘텐츠가 실제로 넘칠 때(작은 화면·큰 글자)만 스크롤이 살아난다. */}
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical={false}
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerTitleRow}>
            <AppIconBadge size={26} />
            <Text style={[styles.headerTitle, { color: colors.text }]}>
              {t("app.name")}
            </Text>
          </View>
          <View style={styles.headerRight}>
            {streak > 0 && (
              <View style={styles.streak}>
                <Text
                  style={[styles.streakText, { color: colors.textSecondary }]}
                >
                  {t("main.streak", { count: streak })}
                </Text>
              </View>
            )}
            <TouchableOpacity
              style={styles.settingsButton}
              onPress={() => router.push("/calendar")}
            >
              <Ionicons name="calendar-outline" size={24} color={colors.text} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.settingsButton}
              onPress={() => router.push("/onboarding")}
            >
              <Ionicons name="settings-outline" size={24} color={colors.text} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Main circle — the hero. Which slot is shown is named just above it,
            and the dot row below doubles as today's progress + navigator. */}
        {/* 스와이프는 원 주변 영역 전체에서 먹는다 — 원 안에서만 잡으면 표적이
            너무 작다. PanResponder는 명확한 가로 드래그만 가로채므로, 이 안의
            원 탭·점 탭·세로 스크롤은 그대로 통과한다. */}
        <View style={styles.circleContainer} {...panResponder.panHandlers}>
          {/* 이름·원·시각수정은 한 슬롯에 속한 한 덩어리라 스와이프 때 함께 민다.
              점과 요약은 전체 슬롯을 대표하는 네비게이터이므로 고정. */}
          <Animated.View
            style={[
              styles.slideGroup,
              { transform: [{ translateX: slideAnim }] },
            ]}
          >
            {/* Fixed-height, single line so the circle below never shifts when
                the slot name length changes between slots. */}
            <View style={styles.slotTitleBox}>
              {selectedSlot && (
                <Text
                  style={[styles.slotTitle, { color: colors.text }]}
                  numberOfLines={1}
                >
                  {selectedSlot.name}
                </Text>
              )}
            </View>
            <View style={styles.circleWrapper}>
              <Animated.View style={{ transform: [{ scale: scaleAnim }] }}>
                <TouchableOpacity
                  style={[
                    styles.mainCircle,
                    // Untaken reads as a pressable surface, not an outline-only
                    // status ring — that lift is what invites the tap. In light
                    // the circle is white and floats on a soft shadow; in dark a
                    // shadow would be invisible, so `untakenFill` lifts it by
                    // being lighter than the background.
                    !isSelectedCompleted && isLight && styles.circleLift,
                    {
                      backgroundColor: isSelectedCompleted
                        ? "transparent"
                        : colors.untakenFill,
                      borderColor: isSelectedCompleted
                        ? "transparent"
                        : colors.uncheckedBorder,
                    },
                  ]}
                  onPress={handleCircleTap}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel={
                    selectedSlot
                      ? t(
                          isSelectedCompleted
                            ? "main.a11y.taken"
                            : "main.a11y.notTaken",
                          { name: selectedSlot.name },
                        )
                      : undefined
                  }
                  accessibilityHint={t(
                    isSelectedCompleted
                      ? "main.a11y.hintUncheck"
                      : "main.a11y.hintCheck",
                  )}
                >
                  {isSelectedCompleted ? (
                    <View style={styles.circleTakenContent}>
                      <Ionicons
                        name="checkmark"
                        size={52}
                        color={colors.greenDark}
                      />
                      {selectedEntry?.at &&
                        (() => {
                          // "언제 먹었나"에 바로 답하는 상대시간을 주인공으로,
                          // 절대시각은 신뢰할 수 있는 앵커로 아래 작게. 24시간이
                          // 지나 상대시간이 비면 절대시각이 자동으로 주 정보가 된다.
                          const relative = formatRelativeTime(
                            selectedEntry.at,
                            now,
                          );
                          const absolute = t("main.takenAt", {
                            time: formatTimeDisplay(selectedEntry.at),
                          });
                          return relative ? (
                            <>
                              <Text
                                style={[
                                  styles.circleTakenPrimary,
                                  { color: colors.greenDark },
                                ]}
                              >
                                {relative}
                              </Text>
                              <Text
                                style={[
                                  styles.circleTakenSecondary,
                                  { color: colors.textSecondary },
                                ]}
                              >
                                {absolute}
                              </Text>
                            </>
                          ) : (
                            <Text
                              style={[
                                styles.circleTakenPrimary,
                                { color: colors.greenDark },
                              ]}
                            >
                              {absolute}
                            </Text>
                          );
                        })()}
                    </View>
                  ) : (
                    selectedSlot && (
                      // Mirrors the taken layout (icon + text stacked inside the
                      // circle) so the circle stays self-contained in both states.
                      <View style={styles.circleUntakenContent}>
                        <LogoSymbol size={64} color={colors.textSecondary} />
                        <Text
                          style={[
                            styles.circleHint,
                            { color: colors.textSecondary },
                          ]}
                        >
                          {t("main.tapToCheck")}
                        </Text>
                      </View>
                    )
                  )}
                </TouchableOpacity>
              </Animated.View>

              {/* Green ring sweeps in on check, disappears on uncheck */}
              <Svg
                width={CIRCLE_SIZE}
                height={CIRCLE_SIZE}
                style={styles.ringOverlay}
                pointerEvents="none"
              >
                <AnimatedCircle
                  cx={CIRCLE_SIZE / 2}
                  cy={CIRCLE_SIZE / 2}
                  r={RING_RADIUS}
                  stroke={colors.greenDark}
                  strokeWidth={RING_STROKE_WIDTH}
                  fill="none"
                  strokeLinecap="round"
                  transform={`rotate(-90 ${CIRCLE_SIZE / 2} ${CIRCLE_SIZE / 2})`}
                  strokeDasharray={[RING_CIRCUMFERENCE, RING_CIRCUMFERENCE]}
                  strokeDashoffset={sweepAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [RING_CIRCUMFERENCE, 0],
                  })}
                />
              </Svg>

              {/* Quick flash right as the ring finishes sweeping */}
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.flashOverlay,
                  {
                    backgroundColor: colors.greenDark,
                    opacity: flashAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0, 0.35],
                    }),
                  },
                ]}
              />
            </View>

            {/* Fixed-height so the circle above never shifts when the taken
              state adds the "시각 수정" link. */}
            <View style={styles.circleFooter}>
              {isSelectedCompleted && (
                <TouchableOpacity onPress={() => setTimeEditVisible(true)}>
                  <Text
                    style={[
                      styles.timeEditLink,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {t("main.editTime")}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </Animated.View>

          {/* Dot indicator = today's progress + slot navigator, in time order.
              Green fill means "taken" (and nothing else); the current slot is
              shown by a neutral halo ring around the dot, never by color. The
              halo is always laid out so the row doesn't shift as it moves. */}
          {sortedSlots.length > 1 && (
            <View style={styles.dotRow}>
              {sortedSlots.map((slot, i) => {
                const taken = isSlotCompleted(slot.id);
                const isCurrent = i === currentIndex;
                return (
                  <TouchableOpacity
                    key={slot.id}
                    onPress={() => selectByIndex(i)}
                    hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                    accessibilityLabel={t(
                      taken ? "main.a11y.taken" : "main.a11y.notTaken",
                      { name: slot.name },
                    )}
                  >
                    <View
                      style={[
                        styles.dotHalo,
                        {
                          borderColor: isCurrent
                            ? colors.uncheckedBorder
                            : "transparent",
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.dot,
                          {
                            backgroundColor: taken
                              ? colors.greenDark
                              : "transparent",
                            borderColor: taken
                              ? colors.greenDark
                              : colors.border,
                          },
                        ]}
                      />
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>

        {/* Summary */}
        <Text style={[styles.summary, { color: colors.textSecondary }]}>
          {t("main.summary", {
            completed: completedCount,
            total: slots.length,
          })}
        </Text>
      </ScrollView>

      {/* 미래 시각은 고를 수 없다 — 아직 오지 않은 시각에 약을 먹었을 수는
          없으므로, 시트가 열리는 순간의 "지금"을 상한으로 넘긴다. */}
      <TimeSheet
        visible={timeEditVisible}
        title={t("timeSheet.edit")}
        initialTime={dateToClock(
          selectedEntry?.at ? new Date(selectedEntry.at) : new Date(),
        )}
        // 자정을 넘긴 복용일(새벽에 어제 취침 전을 고칠 때)은 "HH:MM" 상한으로
        // 표현할 수 없어 막지 않는다.
        maximumTime={
          doseDay === getTodayDate() ? dateToClock(new Date()) : undefined
        }
        onConfirm={handleTimeEditConfirm}
        onCancel={() => setTimeEditVisible(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    padding: 20,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 24,
  },
  headerTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerTitle: {
    fontSize: 28,
    fontWeight: "700",
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  streak: {
    paddingHorizontal: 4,
  },
  streakText: {
    fontSize: 13,
  },
  settingsButton: {
    padding: 4,
  },
  slotTitleBox: {
    height: 26,
    justifyContent: "center",
    marginBottom: 20,
  },
  slotTitle: {
    fontSize: 18,
    fontWeight: "600",
    textAlign: "center",
  },
  dotRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: 28,
  },
  dotHalo: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    justifyContent: "center",
    alignItems: "center",
  },
  dot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    borderWidth: 1.5,
  },
  circleContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  slideGroup: {
    alignItems: "center",
  },
  circleWrapper: {
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    justifyContent: "center",
    alignItems: "center",
  },
  mainCircle: {
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
    borderWidth: 3,
    justifyContent: "center",
    alignItems: "center",
  },
  circleLift: {
    shadowColor: "#000000",
    shadowOpacity: 0.1,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 3,
  },
  ringOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
  },
  flashOverlay: {
    position: "absolute",
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
  },
  circleTakenContent: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  circleUntakenContent: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  circleHint: {
    marginTop: 8,
    fontSize: 14,
    textAlign: "center",
  },
  circleTakenPrimary: {
    marginTop: 6,
    fontSize: 18,
    fontWeight: "700",
    textAlign: "center",
  },
  circleTakenSecondary: {
    marginTop: 2,
    fontSize: 12,
    textAlign: "center",
  },
  circleFooter: {
    height: 44,
    alignItems: "center",
    overflow: "hidden",
  },
  timeEditLink: {
    marginTop: 16,
    fontSize: 13,
    textDecorationLine: "underline",
  },
  summary: {
    textAlign: "center",
    fontSize: 16,
  },
});

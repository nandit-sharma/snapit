import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { colors, radii, spacing, typography } from '../theme';

interface AccuracyRingProps {
  label: string;
  percentage: number | null;
  correct: number;
  total: number;
  color: string;
  lowSample?: boolean;
}

export const AccuracyRing: React.FC<AccuracyRingProps> = ({
  label,
  percentage,
  correct,
  total,
  color,
  lowSample = false,
}) => {
  const size = 84;
  const strokeWidth = 8;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const hasData = percentage !== null && total > 0;
  const clamped = hasData ? Math.max(0, Math.min(100, percentage)) : 0;
  const strokeDashoffset = circumference - (clamped / 100) * circumference;

  return (
    <View style={styles.ringCard}>
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Svg width={size} height={size}>
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            stroke={colors.surfaceAlt}
            strokeWidth={strokeWidth}
            fill="none"
          />
          {hasData ? (
            <Circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              stroke={color}
              strokeWidth={strokeWidth}
              fill="none"
              strokeDasharray={`${circumference} ${circumference}`}
              strokeDashoffset={strokeDashoffset}
              strokeLinecap="round"
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
            />
          ) : null}
        </Svg>
        <View style={styles.ringCenter}>
          <Text style={[styles.ringValue, !hasData && styles.ringValueEmpty]}>
            {hasData ? `${Math.round(clamped)}%` : 'N/A'}
          </Text>
        </View>
      </View>
      <Text style={styles.ringLabel} numberOfLines={2}>
        {label}
      </Text>
      <Text style={styles.ringMeta}>
        {hasData ? `${correct}/${total} verified` : 'Insufficient data'}
      </Text>
      {hasData && lowSample ? (
        <View style={styles.lowSamplePill}>
          <Text style={styles.lowSampleText}>Low sample</Text>
        </View>
      ) : null}
    </View>
  );
};

interface BarItem {
  label: string;
  value: number;
  maxValue?: number;
  displayValue: string;
  color: string;
  sublabel?: string;
}

interface HorizontalBarChartProps {
  items: BarItem[];
  emptyText?: string;
}

export const HorizontalBarChart: React.FC<HorizontalBarChartProps> = ({
  items,
  emptyText = 'No data available yet.',
}) => {
  if (!items || items.length === 0) {
    return <Text style={styles.emptyChartText}>{emptyText}</Text>;
  }

  const computedMax = Math.max(...items.map((i) => i.maxValue ?? i.value), 1);

  return (
    <View style={styles.barsWrap}>
      {items.map((item, idx) => {
        const denom = item.maxValue ?? computedMax;
        const widthPct = denom > 0 ? Math.max(0, Math.min(100, (item.value / denom) * 100)) : 0;
        return (
          <View key={`${item.label}-${idx}`} style={styles.barRow}>
            <View style={styles.barHeader}>
              <Text style={styles.barLabel} numberOfLines={1}>
                {item.label}
              </Text>
              <Text style={styles.barValue}>{item.displayValue}</Text>
            </View>
            <View style={styles.barTrack}>
              <View
                style={[
                  styles.barFill,
                  {
                    width: `${item.value > 0 ? Math.max(widthPct, 4) : 0}%`,
                    backgroundColor: item.color,
                  },
                ]}
              />
            </View>
            {item.sublabel ? <Text style={styles.barSub}>{item.sublabel}</Text> : null}
          </View>
        );
      })}
    </View>
  );
};

interface StackedSegment {
  label: string;
  count: number;
  color: string;
}

interface StackedBarProps {
  segments: StackedSegment[];
  emptyText?: string;
}

export const StackedDistributionBar: React.FC<StackedBarProps> = ({
  segments,
  emptyText = 'No records yet.',
}) => {
  const total = segments.reduce((acc, s) => acc + s.count, 0);
  if (total === 0) {
    return <Text style={styles.emptyChartText}>{emptyText}</Text>;
  }

  return (
    <View style={styles.stackedWrap}>
      <View style={styles.stackedTrack}>
        {segments
          .filter((s) => s.count > 0)
          .map((s) => (
            <View
              key={s.label}
              style={{
                flex: s.count,
                backgroundColor: s.color,
                height: '100%',
              }}
            />
          ))}
      </View>
      <View style={styles.legendRow}>
        {segments.map((s) => (
          <View key={s.label} style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: s.color }]} />
            <Text style={styles.legendText}>
              {s.label}: <Text style={styles.legendCount}>{s.count}</Text>
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  ringCard: {
    width: '48%',
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
    gap: 6,
  },
  ringCenter: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringValue: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  ringValueEmpty: {
    fontSize: typography.sizes.xs + 1,
    color: colors.textTertiary,
  },
  ringLabel: {
    fontSize: typography.sizes.xs + 0.5,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  ringMeta: {
    fontSize: 10.5,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  lowSamplePill: {
    backgroundColor: colors.amberBg,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.full,
  },
  lowSampleText: {
    fontSize: 9.5,
    fontWeight: typography.weights.bold,
    color: colors.amber,
  },
  barsWrap: {
    gap: spacing.sm + 2,
  },
  barRow: {
    gap: 4,
  },
  barHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  barLabel: {
    flex: 1,
    fontSize: typography.sizes.xs + 0.5,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
  },
  barValue: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.bold,
    color: colors.textSecondary,
  },
  barTrack: {
    height: 10,
    borderRadius: radii.full,
    backgroundColor: colors.surfaceAlt,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: radii.full,
  },
  barSub: {
    fontSize: 10,
    color: colors.textTertiary,
  },
  stackedWrap: {
    gap: spacing.sm,
  },
  stackedTrack: {
    flexDirection: 'row',
    height: 14,
    borderRadius: radii.full,
    overflow: 'hidden',
    backgroundColor: colors.surfaceAlt,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendText: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  legendCount: {
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  emptyChartText: {
    fontSize: typography.sizes.xs + 0.5,
    color: colors.textTertiary,
    fontStyle: 'italic',
    paddingVertical: spacing.xs,
  },
});

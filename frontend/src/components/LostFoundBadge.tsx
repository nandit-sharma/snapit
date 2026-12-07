import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { LostFoundItemStatus, LostFoundItemType } from '../types';
import { colors, radii, spacing, typography } from '../theme';

export const LostFoundTypeBadge: React.FC<{ type: LostFoundItemType }> = ({ type }) => {
  const isLost = type === 'lost';
  return (
    <View
      style={[
        styles.pill,
        { backgroundColor: isLost ? colors.amberBg : colors.tealSoft },
      ]}
    >
      <Text
        style={[
          styles.pillText,
          { color: isLost ? colors.amber : colors.tealDark },
        ]}
      >
        {isLost ? 'LOST' : 'FOUND'}
      </Text>
    </View>
  );
};

export const LostFoundStatusBadge: React.FC<{ status: LostFoundItemStatus | string }> = ({
  status,
}) => {
  const map: Record<string, { label: string; bg: string; fg: string }> = {
    open: { label: 'Open', bg: colors.primarySoft, fg: colors.primary },
    claimed: { label: 'Claim Pending', bg: colors.amberBg, fg: colors.amber },
    recovered: { label: 'Recovered', bg: colors.statusResolvedBg, fg: colors.statusResolved },
    returned: { label: 'Returned', bg: colors.statusResolvedBg, fg: colors.statusResolved },
    closed: { label: 'Closed', bg: colors.surfaceAlt, fg: colors.textSecondary },
    flagged: { label: 'Flagged', bg: colors.statusRejectedBg, fg: colors.statusRejected },
    duplicate: { label: 'Duplicate', bg: colors.statusRejectedBg, fg: colors.statusRejected },
    pending: { label: 'Pending', bg: colors.amberBg, fg: colors.amber },
    approved: { label: 'Approved', bg: colors.statusResolvedBg, fg: colors.statusResolved },
    rejected: { label: 'Rejected', bg: colors.statusRejectedBg, fg: colors.statusRejected },
    resolved: { label: 'Resolved', bg: colors.statusResolvedBg, fg: colors.statusResolved },
  };
  const cfg = map[status] || {
    label: String(status).toUpperCase(),
    bg: colors.surfaceAlt,
    fg: colors.textSecondary,
  };

  return (
    <View style={[styles.pill, { backgroundColor: cfg.bg }]}>
      <Text style={[styles.pillText, { color: cfg.fg }]}>{cfg.label}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  pill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radii.full,
    alignSelf: 'flex-start',
  },
  pillText: {
    fontSize: 10,
    fontWeight: typography.weights.bold,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
});

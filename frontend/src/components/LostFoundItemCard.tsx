import React from 'react';
import { View, Text, StyleSheet, Image, TouchableOpacity } from 'react-native';
import { MapPin, Calendar, ChevronRight, Package, Sparkles, AlertTriangle } from 'lucide-react-native';
import { LostFoundItem } from '../types';
import { colors, radii, shadows, spacing, typography } from '../theme';
import { LostFoundStatusBadge, LostFoundTypeBadge } from './LostFoundBadge';

interface LostFoundItemCardProps {
  item: LostFoundItem;
  onPress: () => void;
  showMatchCount?: boolean;
}

export const LostFoundItemCard: React.FC<LostFoundItemCardProps> = ({
  item,
  onPress,
  showMatchCount = true,
}) => {
  const dateText = item.item_date
    ? new Date(item.item_date).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
      })
    : new Date(item.created_at).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
      });

  const isDuplicateFlagged = Boolean(item.additional_details?.possible_duplicate);

  return (
    <TouchableOpacity activeOpacity={0.82} onPress={onPress} style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.badgePair}>
          <LostFoundTypeBadge type={item.item_type} />
          <LostFoundStatusBadge status={item.display_status || item.status} />
          {isDuplicateFlagged ? (
            <View style={styles.dupPill}>
              <AlertTriangle size={10} color={colors.amber} />
              <Text style={styles.dupText}>Possible Dup</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.dateText}>{dateText}</Text>
      </View>

      <View style={styles.bodyRow}>
        {item.image_url ? (
          <Image source={{ uri: item.image_url }} style={styles.thumb} resizeMode="cover" />
        ) : (
          <View style={[styles.thumb, styles.thumbPlaceholder]}>
            <Package size={24} color={colors.textTertiary} />
          </View>
        )}

        <View style={styles.contentCol}>
          <Text style={styles.title} numberOfLines={1}>
            {item.item_name}
          </Text>
          <Text style={styles.metaSub} numberOfLines={1}>
            {[item.category, item.color, item.brand].filter(Boolean).join(' • ')}
          </Text>

          <View style={styles.locRow}>
            <MapPin size={12} color={colors.teal} />
            <Text style={styles.locText} numberOfLines={1}>
              {item.approximate_location || item.location || 'Campus'}
            </Text>
          </View>

          {item.description ? (
            <Text style={styles.descText} numberOfLines={2}>
              {item.description}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.footerRow}>
        <View style={styles.footerLeft}>
          {showMatchCount && (item.match_count || 0) > 0 ? (
            <View style={styles.matchPill}>
              <Sparkles size={11} color={colors.aiBadge} />
              <Text style={styles.matchPillText}>
                {item.match_count} Potential Match{item.match_count === 1 ? '' : 'es'}
              </Text>
            </View>
          ) : (
            <View style={styles.dateChip}>
              <Calendar size={11} color={colors.textTertiary} />
              <Text style={styles.dateChipText}>{item.category || 'Item'}</Text>
            </View>
          )}
        </View>
        <ChevronRight size={17} color={colors.textTertiary} />
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  badgePair: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  dupPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: colors.amberBg,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.full,
  },
  dupText: {
    fontSize: 10,
    fontWeight: typography.weights.bold,
    color: colors.amber,
  },
  dateText: {
    fontSize: 11,
    color: colors.textTertiary,
    fontWeight: typography.weights.medium,
  },
  bodyRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginBottom: spacing.sm,
  },
  thumb: {
    width: 72,
    height: 72,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceAlt,
  },
  thumbPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  contentCol: {
    flex: 1,
    justifyContent: 'center',
  },
  title: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginBottom: 2,
  },
  metaSub: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    fontWeight: typography.weights.medium,
    marginBottom: 4,
  },
  locRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 4,
  },
  locText: {
    fontSize: typography.sizes.xs,
    color: colors.tealDark,
    fontWeight: typography.weights.semibold,
    flex: 1,
  },
  descText: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    lineHeight: 16,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: spacing.xs + 3,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  footerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  matchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.aiBadgeBg,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radii.full,
  },
  matchPillText: {
    fontSize: 11,
    fontWeight: typography.weights.bold,
    color: colors.aiBadge,
  },
  dateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dateChipText: {
    fontSize: 11,
    color: colors.textTertiary,
  },
});

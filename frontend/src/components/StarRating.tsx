import React from 'react';
import { View, TouchableOpacity, Text, StyleSheet } from 'react-native';
import { Star } from 'lucide-react-native';
import { colors, spacing, typography } from '../theme';

interface StarRatingProps {
  value: number;
  onChange?: (rating: number) => void;
  size?: number;
  readonly?: boolean;
  showLabel?: boolean;
}

const LABELS: Record<number, string> = {
  1: 'Poor',
  2: 'Fair',
  3: 'Good',
  4: 'Very Good',
  5: 'Excellent',
};

export const StarRating: React.FC<StarRatingProps> = ({
  value,
  onChange,
  size = 28,
  readonly = false,
  showLabel = false,
}) => {
  return (
    <View style={styles.container}>
      <View style={styles.starsRow}>
        {[1, 2, 3, 4, 5].map((star) => {
          const filled = star <= value;
          const StarIcon = (
            <Star
              size={size}
              color={filled ? colors.warning : colors.borderDark}
              fill={filled ? colors.warning : 'transparent'}
            />
          );
          if (readonly || !onChange) {
            return (
              <View key={star} style={styles.starWrap}>
                {StarIcon}
              </View>
            );
          }
          return (
            <TouchableOpacity
              key={star}
              activeOpacity={0.7}
              onPress={() => onChange(star)}
              style={styles.starBtn}
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              accessibilityLabel={`Rate ${star} out of 5 stars`}
            >
              {StarIcon}
            </TouchableOpacity>
          );
        })}
      </View>
      {showLabel && value >= 1 && value <= 5 ? (
        <Text style={styles.label}>
          {value}/5 · {LABELS[value]}
        </Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    alignItems: 'flex-start',
    gap: spacing.xs,
  },
  starsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  starWrap: {
    padding: 2,
  },
  starBtn: {
    padding: 2,
  },
  label: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.semibold,
    color: colors.textSecondary,
  },
});

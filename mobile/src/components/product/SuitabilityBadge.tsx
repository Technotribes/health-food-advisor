import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '../../theme';
import type { SuitabilityStatus } from '../../types';

const SUITABILITY_META: Record<
  SuitabilityStatus,
  { label: string; backgroundColor: string; textColor: string }
> = {
  recommended: {
    label: 'Recommended',
    backgroundColor: colors.successLight,
    textColor: colors.success,
  },
  caution: {
    label: 'Caution',
    backgroundColor: colors.warningLight,
    textColor: colors.warning,
  },
  avoid: {
    label: 'Avoid',
    backgroundColor: colors.errorLight,
    textColor: colors.error,
  },
};

interface SuitabilityBadgeProps {
  status: SuitabilityStatus;
}

export function SuitabilityBadge({ status }: SuitabilityBadgeProps) {
  const meta = SUITABILITY_META[status];

  return (
    <View style={[styles.badge, { backgroundColor: meta.backgroundColor }]}>
      <Text style={[styles.text, { color: meta.textColor }]}>{meta.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radii.full,
  },
  text: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.bold,
  },
});

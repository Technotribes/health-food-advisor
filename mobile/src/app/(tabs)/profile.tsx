import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AppHeader, Card, ScreenContainer, SectionHeader } from '../../components';
import { getApiConfig } from '../../config/env';
import { MOCK_USER_PROFILE } from '../../data/mockData';
import { colors, radii, spacing, typography } from '../../theme';

interface TagListProps {
  items: string[];
}

function TagList({ items }: TagListProps) {
  return (
    <View style={styles.tagRow}>
      {items.map((item) => (
        <View key={item} style={styles.tag}>
          <Text style={styles.tagText}>{item}</Text>
        </View>
      ))}
    </View>
  );
}

export default function ProfileScreen() {
  const apiConfig = getApiConfig();

  return (
    <ScreenContainer>
      <AppHeader
        badgeText="PROFILE"
        title="Health Profile"
        subtitle="Placeholder dietary profile using synthetic data."
      />

      <Card>
        <Text style={styles.name}>{MOCK_USER_PROFILE.displayName}</Text>
        <Text style={styles.role}>Stage 1 Mock Profile</Text>

        <Text style={styles.groupLabel}>Dietary Preferences</Text>
        <TagList items={MOCK_USER_PROFILE.dietaryPreferences} />

        <Text style={styles.groupLabel}>Allergies</Text>
        <TagList items={MOCK_USER_PROFILE.allergies} />

        <Text style={styles.groupLabel}>Health Conditions</Text>
        <TagList items={MOCK_USER_PROFILE.healthConditions} />
      </Card>

      <SectionHeader title="Environment Configuration" />
      <Card variant="muted">
        <View style={styles.configRow}>
          <Text style={styles.configLabel}>Environment</Text>
          <Text style={styles.configValue}>{apiConfig.appEnv}</Text>
        </View>
        <View style={styles.configRow}>
          <Text style={styles.configLabel}>API Mode</Text>
          <Text style={styles.configValue}>
            {apiConfig.configStatus === 'configured'
              ? 'Configured via EXPO_PUBLIC_API_BASE_URL'
              : apiConfig.configStatus === 'invalid'
                ? 'Invalid API URL (using Mock Data Mode)'
                : 'Mock Data Mode (no API URL set)'}
          </Text>
        </View>
        <View style={styles.configRow}>
          <Text style={styles.configLabel}>Request Timeout</Text>
          <Text style={styles.configValue}>{apiConfig.requestTimeoutMs} ms</Text>
        </View>
      </Card>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  name: {
    fontSize: typography.sizes.xl,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  role: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    marginTop: spacing.xs,
    marginBottom: spacing.lg,
  },
  groupLabel: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  tag: {
    backgroundColor: colors.primaryLight,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radii.full,
  },
  tagText: {
    color: colors.primary,
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.semibold,
  },
  configRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.xs,
    gap: spacing.md,
  },
  configLabel: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
  },
  configValue: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    flexShrink: 1,
    textAlign: 'right',
  },
});

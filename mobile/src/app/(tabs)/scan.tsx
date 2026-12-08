import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { AppHeader, Card, ScreenContainer } from '../../components';
import { CameraScanPrototype } from '../../components/scan/CameraScanPrototype';
import { colors, radii, spacing, typography } from '../../theme';

export default function ScanScreen() {
  const router = useRouter();

  return (
    <ScreenContainer>
      <AppHeader
        badgeText="SCAN"
        title="Scan Food Label"
        subtitle="Use the camera prototype to capture an ingredients label."
      />

      <CameraScanPrototype />

      <Card variant="muted">
        <Text style={styles.sampleTitle}>Sample Product Analysis</Text>
        <Text style={styles.sampleDescription}>
          Preview how a scanned product recommendation screen will look using
          synthetic data.
        </Text>
        <TouchableOpacity
          style={styles.secondaryButton}
          onPress={() => router.push('/product/prod-001')}
          activeOpacity={0.8}
        >
          <Text style={styles.secondaryButtonText}>View Sample Result</Text>
        </TouchableOpacity>
      </Card>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  sampleTitle: {
    fontSize: typography.sizes.lg,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginBottom: spacing.xs,
  },
  sampleDescription: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    lineHeight: typography.lineHeights.tight,
    marginBottom: spacing.md,
  },
  secondaryButton: {
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: colors.primary,
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
  },
});

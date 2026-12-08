import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  AppHeader,
  Card,
  ScreenContainer,
  SectionHeader,
  SuitabilityBadge,
} from '../../components';
import { MOCK_PRODUCTS, MOCK_USER_PROFILE } from '../../data/mockData';
import { colors, radii, spacing, typography } from '../../theme';

export default function HomeScreen() {
  const router = useRouter();
  const recentProducts = MOCK_PRODUCTS.slice(0, 2);

  return (
    <ScreenContainer>
      <AppHeader
        badgeText="HFA"
        title="Health Food Advisor"
        subtitle={`Welcome, ${MOCK_USER_PROFILE.displayName}. Understand what's inside your food.`}
      />

      <Card>
        <Text style={styles.cardTitle}>Quick Food Check</Text>
        <Text style={styles.cardDescription}>
          Scan a packaged food ingredients label to review suitability against
          your dietary preferences and allergies.
        </Text>
        <TouchableOpacity
          style={styles.primaryButton}
          onPress={() => router.push('/scan')}
          activeOpacity={0.85}
        >
          <Text style={styles.primaryButtonText}>Open Label Scanner</Text>
        </TouchableOpacity>
      </Card>

      <SectionHeader
        title="Recent Scans"
        actionLabel="View All"
        onActionPress={() => router.push('/history')}
      />

      {recentProducts.map((product) => (
        <TouchableOpacity
          key={product.id}
          onPress={() => router.push(`/product/${product.id}`)}
          activeOpacity={0.8}
        >
          <Card>
            <View style={styles.rowBetween}>
              <View style={styles.productInfo}>
                <Text style={styles.productName}>{product.name}</Text>
                <Text style={styles.productMeta}>
                  {product.brand} · {product.scannedAt}
                </Text>
              </View>
              <SuitabilityBadge status={product.suitability} />
            </View>
            <Text style={styles.productSummary}>{product.summary}</Text>
          </Card>
        </TouchableOpacity>
      ))}

      <Text style={styles.footer}>Your food. Your health. Your choice.</Text>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  cardTitle: {
    fontSize: typography.sizes.xl,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginBottom: spacing.sm,
  },
  cardDescription: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    lineHeight: typography.lineHeights.tight,
    marginBottom: spacing.lg,
  },
  primaryButton: {
    backgroundColor: colors.primary,
    paddingVertical: spacing.lg,
    borderRadius: radii.md,
    alignItems: 'center',
  },
  primaryButtonText: {
    color: colors.textInverse,
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  productInfo: {
    flex: 1,
  },
  productName: {
    fontSize: typography.sizes.lg,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  productMeta: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  productSummary: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    lineHeight: typography.lineHeights.tight,
  },
  footer: {
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: spacing.md,
    marginBottom: spacing.xl,
    fontSize: typography.sizes.sm,
  },
});

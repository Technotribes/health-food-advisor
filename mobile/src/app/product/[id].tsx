import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  AppHeader,
  Card,
  EmptyState,
  ScreenContainer,
  SectionHeader,
  SuitabilityBadge,
} from '../../components';
import { getMockProductById } from '../../data/mockData';
import { colors, radii, spacing, typography } from '../../theme';

export default function ProductDetailScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const product = id ? getMockProductById(id) : undefined;

  if (!product) {
    return (
      <ScreenContainer>
        <EmptyState
          title="Product not found"
          description="We could not find a synthetic product record for this item."
          actionLabel="Back to History"
          onAction={() => router.replace('/history')}
        />
      </ScreenContainer>
    );
  }

  const nutritionRows = [
    { label: 'Calories', value: product.nutritionHighlights.calories },
    { label: 'Sugar', value: product.nutritionHighlights.sugar },
    { label: 'Sodium', value: product.nutritionHighlights.sodium },
    { label: 'Fiber', value: product.nutritionHighlights.fiber },
  ];

  return (
    <ScreenContainer edges={['left', 'right', 'bottom']}>
      <AppHeader
        badgeText={product.category.toUpperCase()}
        title={product.name}
        subtitle={`${product.brand} · Barcode ${product.barcode}`}
      />

      <Card>
        <View style={styles.badgeRow}>
          <SuitabilityBadge status={product.suitability} />
          <Text style={styles.scannedAt}>{product.scannedAt}</Text>
        </View>
        <Text style={styles.summary}>{product.summary}</Text>
      </Card>

      <SectionHeader title="Ingredients" />
      <Card>
        {product.ingredients.map((ingredient, index) => (
          <View
            key={ingredient}
            style={[
              styles.ingredientRow,
              index < product.ingredients.length - 1 && styles.rowBorder,
            ]}
          >
            <Text style={styles.ingredientText}>{ingredient}</Text>
          </View>
        ))}
      </Card>

      <SectionHeader title="Nutrition Highlights" />
      <Card variant="muted">
        <View style={styles.nutritionGrid}>
          {nutritionRows.map((item) => (
            <View key={item.label} style={styles.nutritionCell}>
              <Text style={styles.nutritionValue}>{item.value}</Text>
              <Text style={styles.nutritionLabel}>{item.label}</Text>
            </View>
          ))}
        </View>
      </Card>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  badgeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  scannedAt: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
  },
  summary: {
    fontSize: typography.sizes.md,
    color: colors.textPrimary,
    lineHeight: typography.lineHeights.normal,
  },
  ingredientRow: {
    paddingVertical: spacing.sm,
  },
  rowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  ingredientText: {
    fontSize: typography.sizes.sm,
    color: colors.textPrimary,
  },
  nutritionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  nutritionCell: {
    width: '47%',
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  nutritionValue: {
    fontSize: typography.sizes.lg,
    fontWeight: typography.weights.bold,
    color: colors.primary,
  },
  nutritionLabel: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
});

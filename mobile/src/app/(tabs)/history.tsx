import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  AppHeader,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenContainer,
  SuitabilityBadge,
} from '../../components';
import { MOCK_PRODUCTS } from '../../data/mockData';
import { colors, radii, spacing, typography } from '../../theme';

type PreviewState = 'populated' | 'loading' | 'error' | 'empty';

const STATE_OPTIONS: { key: PreviewState; label: string }[] = [
  { key: 'populated', label: 'Items' },
  { key: 'loading', label: 'Loading' },
  { key: 'error', label: 'Error' },
  { key: 'empty', label: 'Empty' },
];

export default function HistoryScreen() {
  const router = useRouter();
  const [viewState, setViewState] = useState<PreviewState>('populated');

  return (
    <ScreenContainer>
      <AppHeader
        badgeText="HISTORY"
        title="Scan History"
        subtitle="Synthetic scan history and reusable UI state previews."
      />

      <View style={styles.stateSwitcher}>
        {STATE_OPTIONS.map((option) => {
          const active = viewState === option.key;
          return (
            <TouchableOpacity
              key={option.key}
              style={[styles.chip, active && styles.chipActive]}
              onPress={() => setViewState(option.key)}
              activeOpacity={0.8}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                {option.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {viewState === 'loading' ? (
        <LoadingState message="Loading your scan history..." />
      ) : null}

      {viewState === 'error' ? (
        <ErrorState
          title="Unable to load history"
          message="Could not reach the HFA service. Check your connection and try again."
          onRetry={() => setViewState('populated')}
        />
      ) : null}

      {viewState === 'empty' ? (
        <EmptyState
          title="No scanned products yet"
          description="Scan your first food label to see personalized ingredient insights here."
          actionLabel="Scan a Product"
          onAction={() => router.push('/scan')}
        />
      ) : null}

      {viewState === 'populated'
        ? MOCK_PRODUCTS.map((product) => (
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
                      {product.brand} · {product.category}
                    </Text>
                  </View>
                  <SuitabilityBadge status={product.suitability} />
                </View>
                <Text style={styles.summary}>{product.summary}</Text>
                <Text style={styles.timestamp}>Scanned: {product.scannedAt}</Text>
              </Card>
            </TouchableOpacity>
          ))
        : null}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  stateSwitcher: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginBottom: spacing.lg,
  },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  chipText: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.semibold,
    color: colors.textSecondary,
  },
  chipTextActive: {
    color: colors.textInverse,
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
  summary: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    lineHeight: typography.lineHeights.tight,
    marginBottom: spacing.sm,
  },
  timestamp: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
  },
});

import React from 'react';
import { useRouter } from 'expo-router';
import { EmptyState, ScreenContainer } from '../components';

export default function NotFoundScreen() {
  const router = useRouter();

  return (
    <ScreenContainer>
      <EmptyState
        title="Screen not found"
        description="The requested screen does not exist in this version of Health Food Advisor."
        actionLabel="Go to Home"
        onAction={() => router.replace('/')}
      />
    </ScreenContainer>
  );
}

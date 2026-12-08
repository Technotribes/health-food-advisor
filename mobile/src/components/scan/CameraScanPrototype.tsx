import React, { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { colors, radii, spacing, typography } from '../../theme';
import { Card } from '../layout/Card';

/**
 * Preserved Stage 1 Expo camera scanning prototype.
 * Captures a food label photo, populates mock OCR ingredient text,
 * and allows the user to review and confirm ingredients.
 */
export function CameraScanPrototype() {
  const [permission, requestPermission] = useCameraPermissions();
  const [cameraOpen, setCameraOpen] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [ingredients, setIngredients] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [camera, setCamera] = useState<CameraView | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);

  const canConfirm = ingredients.trim().length > 0;

  const openCamera = async () => {
    setPermissionDenied(false);
    setCaptureError(null);
    if (!permission?.granted) {
      const result = await requestPermission();
      if (!result.granted) {
        setPermissionDenied(true);
        return;
      }
    }
    setCameraOpen(true);
  };

  const closeCamera = () => {
    if (isCapturing) return;
    setCaptureError(null);
    setCameraOpen(false);
  };

  const capturePhoto = async () => {
    if (!camera || isCapturing) return;

    setIsCapturing(true);
    setCaptureError(null);

    try {
      const result = await camera.takePictureAsync();

      if (!result?.uri) {
        setCaptureError('Could not capture label photo. Please try again.');
        return;
      }

      setPhoto(result.uri);
      setCameraOpen(false);
      setConfirmed(false);

      // Mock OCR text for the prototype.
      setIngredients(
        'Wheat flour, Sugar, Vegetable oil, Milk solids, Salt, Emulsifier'
      );
    } catch {
      setCaptureError('Failed to capture label photo. Please try again.');
    } finally {
      setIsCapturing(false);
    }
  };

  const handleConfirmIngredients = () => {
    if (!canConfirm) return;
    setConfirmed(true);
  };

  return (
    <>
      <Modal
        visible={cameraOpen}
        animationType="slide"
        onRequestClose={closeCamera}
      >
        <View style={styles.cameraContainer}>
          <CameraView
            ref={(ref) => setCamera(ref)}
            style={styles.camera}
            facing="back"
          />
          {captureError ? (
            <View style={styles.captureErrorBanner}>
              <Text style={styles.captureErrorText}>{captureError}</Text>
            </View>
          ) : null}
          <TouchableOpacity
            style={[
              styles.captureButton,
              isCapturing && styles.captureButtonDisabled,
            ]}
            onPress={capturePhoto}
            disabled={isCapturing}
            activeOpacity={0.8}
          >
            {isCapturing ? (
              <View style={styles.capturingRow}>
                <ActivityIndicator size="small" color={colors.textInverse} />
                <Text style={styles.captureText}>Capturing...</Text>
              </View>
            ) : (
              <Text style={styles.captureText}>Capture Label</Text>
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.cancelButton, isCapturing && styles.cancelButtonDisabled]}
            onPress={closeCamera}
            disabled={isCapturing}
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </Modal>

      <Card>
        <Text style={styles.cardTitle}>Scan Food Label</Text>
        <Text style={styles.description}>
          Capture the ingredients label of a packaged food product.
        </Text>

        {permissionDenied ? (
          <Text style={styles.permissionNotice}>
            Camera permission is required to scan a food label.
          </Text>
        ) : null}

        <TouchableOpacity style={styles.primaryButton} onPress={openCamera}>
          <Text style={styles.buttonText}>Open Camera</Text>
        </TouchableOpacity>
      </Card>

      {photo ? (
        <Card>
          <Text style={styles.cardTitle}>Captured Label</Text>
          <Image source={{ uri: photo }} style={styles.preview} />

          <Text style={styles.cardTitle}>Sample / Mock OCR Ingredients</Text>
          <Text style={styles.description}>
            Actual OCR processing is not implemented yet. The sample text below
            is mock data for prototype testing—you can edit it before
            confirming.
          </Text>

          <TextInput
            style={styles.input}
            multiline
            value={ingredients}
            onChangeText={(value) => {
              setIngredients(value);
              setConfirmed(false);
            }}
            placeholder="Sample ingredient text will appear here"
            placeholderTextColor={colors.textSecondary}
          />

          {!canConfirm ? (
            <Text style={styles.validationHint}>
              Enter at least one ingredient before confirming.
            </Text>
          ) : null}

          <TouchableOpacity
            style={[
              styles.primaryButton,
              !canConfirm && styles.primaryButtonDisabled,
            ]}
            onPress={handleConfirmIngredients}
            disabled={!canConfirm}
            activeOpacity={0.85}
          >
            <Text style={styles.buttonText}>Confirm Ingredients</Text>
          </TouchableOpacity>

          {confirmed && canConfirm ? (
            <Text style={styles.success}>
              Ingredients confirmed for prototype.
            </Text>
          ) : null}
        </Card>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  cardTitle: {
    fontSize: typography.sizes.xl,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginBottom: spacing.sm,
  },
  description: {
    color: colors.textSecondary,
    fontSize: typography.sizes.sm,
    lineHeight: typography.lineHeights.tight,
    marginBottom: spacing.lg,
  },
  permissionNotice: {
    color: colors.error,
    fontSize: typography.sizes.sm,
    marginBottom: spacing.md,
  },
  primaryButton: {
    backgroundColor: colors.primary,
    padding: spacing.lg,
    borderRadius: radii.md,
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  primaryButtonDisabled: {
    backgroundColor: colors.border,
  },
  validationHint: {
    color: colors.textSecondary,
    fontSize: typography.sizes.xs,
    marginBottom: spacing.xs,
  },
  buttonText: {
    color: colors.textInverse,
    fontWeight: typography.weights.bold,
    fontSize: typography.sizes.md,
  },
  preview: {
    width: '100%',
    height: 210,
    borderRadius: radii.md,
    marginBottom: spacing.xl,
  },
  input: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.md,
    minHeight: 120,
    textAlignVertical: 'top',
    fontSize: typography.sizes.md,
    color: colors.textPrimary,
    marginBottom: spacing.sm,
  },
  success: {
    color: colors.success,
    fontWeight: typography.weights.bold,
    marginTop: spacing.md,
    textAlign: 'center',
  },
  cameraContainer: {
    flex: 1,
    backgroundColor: colors.overlayDark,
  },
  camera: {
    flex: 1,
  },
  captureButton: {
    backgroundColor: colors.primary,
    padding: spacing.xl,
    alignItems: 'center',
  },
  captureButtonDisabled: {
    backgroundColor: colors.primaryDark,
    opacity: 0.75,
  },
  capturingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  captureErrorBanner: {
    backgroundColor: colors.errorLight,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.error,
  },
  captureErrorText: {
    color: colors.error,
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    textAlign: 'center',
  },
  captureText: {
    color: colors.textInverse,
    fontSize: typography.sizes.lg,
    fontWeight: typography.weights.bold,
  },
  cancelButton: {
    backgroundColor: colors.overlayButton,
    padding: spacing.lg,
    alignItems: 'center',
  },
  cancelButtonDisabled: {
    opacity: 0.5,
  },
  cancelText: {
    color: colors.textInverse,
    fontSize: typography.sizes.md,
  },
});

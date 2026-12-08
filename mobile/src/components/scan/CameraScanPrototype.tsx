import React, { useState } from 'react';
import {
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

  const openCamera = async () => {
    setPermissionDenied(false);
    if (!permission?.granted) {
      const result = await requestPermission();
      if (!result.granted) {
        setPermissionDenied(true);
        return;
      }
    }
    setCameraOpen(true);
  };

  const capturePhoto = async () => {
    if (!camera) return;

    const result = await camera.takePictureAsync();

    if (result?.uri) {
      setPhoto(result.uri);
      setCameraOpen(false);
      setConfirmed(false);

      // Mock OCR text for the prototype.
      setIngredients(
        'Wheat flour, Sugar, Vegetable oil, Milk solids, Salt, Emulsifier'
      );
    }
  };

  return (
    <>
      <Modal
        visible={cameraOpen}
        animationType="slide"
        onRequestClose={() => setCameraOpen(false)}
      >
        <View style={styles.cameraContainer}>
          <CameraView
            ref={(ref) => setCamera(ref)}
            style={styles.camera}
            facing="back"
          />
          <TouchableOpacity style={styles.captureButton} onPress={capturePhoto}>
            <Text style={styles.captureText}>Capture Label</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.cancelButton}
            onPress={() => setCameraOpen(false)}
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

          <TouchableOpacity
            style={styles.primaryButton}
            onPress={() => setConfirmed(true)}
          >
            <Text style={styles.buttonText}>Confirm Ingredients</Text>
          </TouchableOpacity>

          {confirmed ? (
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
  cancelText: {
    color: colors.textInverse,
    fontSize: typography.sizes.md,
  },
});

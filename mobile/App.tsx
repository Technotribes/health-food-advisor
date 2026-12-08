
import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  TextInput,
  ScrollView,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { CameraView, useCameraPermissions } from 'expo-camera';

export default function App() {
  const [permission, requestPermission] = useCameraPermissions();
  const [cameraOpen, setCameraOpen] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [ingredients, setIngredients] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [camera, setCamera] = useState<CameraView | null>(null);

  const openCamera = async () => {
    if (!permission?.granted) {
      const result = await requestPermission();
      if (!result.granted) return;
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

  if (cameraOpen) {
    return (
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
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <StatusBar style="dark" />

      <Text style={styles.logo}>HFA</Text>
      <Text style={styles.title}>Health Food Advisor</Text>
      <Text style={styles.subtitle}>
        Understand what's inside your food.
      </Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Scan Food Label</Text>
        <Text style={styles.description}>
          Capture the ingredients label of a packaged food product.
        </Text>

        <TouchableOpacity style={styles.primaryButton} onPress={openCamera}>
          <Text style={styles.buttonText}>Open Camera</Text>
        </TouchableOpacity>
      </View>

      {photo && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Captured Label</Text>
          <Image source={{ uri: photo }} style={styles.preview} />

          <Text style={styles.cardTitle}>Extracted Ingredients</Text>
          <Text style={styles.description}>
            Review and correct the extracted text before confirming.
          </Text>

          <TextInput
            style={styles.input}
            multiline
            value={ingredients}
            onChangeText={(value) => {
              setIngredients(value);
              setConfirmed(false);
            }}
            placeholder="Ingredient text will appear here"
          />

          <TouchableOpacity
            style={styles.primaryButton}
            onPress={() => setConfirmed(true)}
          >
            <Text style={styles.buttonText}>Confirm Ingredients</Text>
          </TouchableOpacity>

          {confirmed && (
            <Text style={styles.success}>
              Ingredients validated successfully!
            </Text>
          )}
        </View>
      )}

      <Text style={styles.footer}>Your food. Your health. Your choice.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    backgroundColor: '#F5F8F4',
    padding: 22,
    paddingTop: 65,
  },
  logo: {
    fontSize: 34,
    fontWeight: 'bold',
    color: '#287A48',
  },
  title: {
    fontSize: 25,
    fontWeight: 'bold',
    color: '#193B29',
    marginTop: 8,
  },
  subtitle: {
    fontSize: 15,
    color: '#68766C',
    marginTop: 8,
    marginBottom: 28,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 20,
    marginBottom: 20,
  },
  cardTitle: {
    fontSize: 19,
    fontWeight: 'bold',
    color: '#193B29',
    marginBottom: 10,
  },
  description: {
    color: '#68766C',
    fontSize: 14,
    lineHeight: 21,
    marginBottom: 18,
  },
  primaryButton: {
    backgroundColor: '#287A48',
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 10,
  },
  buttonText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 16,
  },
  preview: {
    width: '100%',
    height: 210,
    borderRadius: 12,
    marginBottom: 20,
  },
  input: {
    backgroundColor: '#F5F8F4',
    borderWidth: 1,
    borderColor: '#D6E1D7',
    borderRadius: 12,
    padding: 14,
    minHeight: 120,
    textAlignVertical: 'top',
    fontSize: 15,
    color: '#193B29',
  },
  success: {
    color: '#287A48',
    fontWeight: 'bold',
    marginTop: 15,
    textAlign: 'center',
  },
  footer: {
    color: '#68766C',
    textAlign: 'center',
    marginTop: 15,
    marginBottom: 25,
  },
  cameraContainer: {
    flex: 1,
    backgroundColor: '#000000',
  },
  camera: {
    flex: 1,
  },
  captureButton: {
    backgroundColor: '#287A48',
    padding: 18,
    alignItems: 'center',
  },
  captureText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: 'bold',
  },
  cancelButton: {
    backgroundColor: '#222222',
    padding: 15,
    alignItems: 'center',
  },
  cancelText: {
    color: '#FFFFFF',
    fontSize: 15,
  },
});

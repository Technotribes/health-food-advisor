export type SuitabilityStatus = 'recommended' | 'caution' | 'avoid';

export interface MockProduct {
  id: string;
  name: string;
  brand: string;
  category: string;
  barcode: string;
  suitability: SuitabilityStatus;
  summary: string;
  ingredients: string[];
  nutritionHighlights: {
    calories: string;
    sugar: string;
    sodium: string;
    fiber: string;
  };
  scannedAt: string;
}

export interface MockUserProfile {
  displayName: string;
  dietaryPreferences: string[];
  allergies: string[];
  healthConditions: string[];
}

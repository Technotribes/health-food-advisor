import type { MockProduct, MockUserProfile } from '../types';

export const MOCK_USER_PROFILE: MockUserProfile = {
  displayName: 'Alex Morgan',
  dietaryPreferences: ['Low Added Sugar', 'High Fiber'],
  allergies: ['Peanuts', 'Tree Nuts'],
  healthConditions: ['Mild Lactose Sensitivity'],
};

export const MOCK_PRODUCTS: MockProduct[] = [
  {
    id: 'prod-001',
    name: 'Rolled Oats & Chia Granola',
    brand: 'GreenValley Foods',
    category: 'Breakfast Cereals',
    barcode: '8901234567890',
    suitability: 'recommended',
    summary: 'Matches your high-fiber goal with low added sugar and no listed allergens.',
    ingredients: [
      'Whole Grain Rolled Oats',
      'Chia Seeds',
      'Sunflower Oil',
      'Cinnamon',
      'Sea Salt',
    ],
    nutritionHighlights: {
      calories: '190 kcal',
      sugar: '3 g',
      sodium: '95 mg',
      fiber: '6 g',
    },
    scannedAt: 'Today, 09:40 AM',
  },
  {
    id: 'prod-002',
    name: 'Creamy Tomato Basil Soup',
    brand: 'HearthKitchen',
    category: 'Ready Meals',
    barcode: '8901234567891',
    suitability: 'caution',
    summary: 'Contains milk solids which may conflict with mild lactose sensitivity.',
    ingredients: [
      'Tomatoes',
      'Water',
      'Cream (Milk)',
      'Basil',
      'Sugar',
      'Sea Salt',
    ],
    nutritionHighlights: {
      calories: '140 kcal',
      sugar: '8 g',
      sodium: '480 mg',
      fiber: '2 g',
    },
    scannedAt: 'Yesterday, 07:15 PM',
  },
  {
    id: 'prod-003',
    name: 'Honey Roasted Almond Crunch Bar',
    brand: 'TrailPeak',
    category: 'Snacks',
    barcode: '8901234567892',
    suitability: 'avoid',
    summary: 'Contains almonds (tree nuts) and high added sugar.',
    ingredients: [
      'Almonds',
      'Honey',
      'Sugar',
      'Palm Kernel Oil',
      'Soy Lecithin',
    ],
    nutritionHighlights: {
      calories: '230 kcal',
      sugar: '14 g',
      sodium: '110 mg',
      fiber: '3 g',
    },
    scannedAt: '2 days ago',
  },
];

export function getMockProductById(id: string): MockProduct | undefined {
  return MOCK_PRODUCTS.find((product) => product.id === id);
}

# HFA Mobile Application

Expo + React Native + TypeScript mobile shell for **Health Food Advisor (HFA)** using **Expo Router**.

## Getting Started

1. Install dependencies from the repository root (`pnpm install`) or inside `mobile/` (`npx expo install` when adding Expo SDK packages).
2. Copy `.env.example` to `.env` if you want to configure a local backend URL:
   ```bash
   cp .env.example .env
   ```
   - `EXPO_PUBLIC_APP_ENV`: `development` | `staging` | `production` (defaults to `development`)
   - `EXPO_PUBLIC_API_BASE_URL`: Backend API base URL without a trailing slash (optional; when omitted, the app runs in synthetic/mock data mode).
3. Start the Expo development server:
   ```bash
   npx expo start
   ```

## Available Scripts

| Command             | Purpose                                  |
| ------------------- | ---------------------------------------- |
| `npm start`         | Start Expo Metro bundler                 |
| `npm run android`   | Launch on Android emulator/device        |
| `npm run ios`       | Launch on iOS simulator/device           |
| `npm run web`       | Launch in web browser                    |
| `npm run typecheck` | Run TypeScript type check (`tsc --noEmit`) |

## Folder Structure

```text
mobile/
  src/
    app/                  # Expo Router file-based routes
      _layout.tsx         # Root Stack navigator
      +not-found.tsx      # Fallback 404 screen
      (tabs)/
        _layout.tsx       # Bottom Tab navigator (Home, Scan, History, Profile)
        index.tsx         # Home screen
        scan.tsx          # Scan screen (hosts preserved Expo camera prototype)
        history.tsx       # History screen (includes Loading/Error/Empty previews)
        profile.tsx       # Profile & environment status screen
      product/[id].tsx    # Product analysis detail placeholder screen
    components/
      layout/             # ScreenContainer, AppHeader, Card, SectionHeader
      feedback/           # LoadingState, ErrorState, EmptyState
      product/            # SuitabilityBadge
      scan/               # CameraScanPrototype (preserved camera label scanner)
    config/               # Environment-specific API base URL handling (env.ts)
    data/                 # Synthetic/mock data for Stage 1
    theme/                # Design tokens (colors, spacing, radii, typography, shadows)
    types/                # Shared TypeScript interfaces
```

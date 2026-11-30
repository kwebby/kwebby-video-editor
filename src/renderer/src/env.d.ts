/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/// <reference types="vite/client" />
import type { DesktopApi } from '@shared/types';

declare global {
  interface Window {
    api: DesktopApi;
  }
}

export {};

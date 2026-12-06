/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

export {};

declare global {
  interface Navigator {
    audioSession?: {
      type: string;
    };
  }
}

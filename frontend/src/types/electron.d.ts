export {};

declare global {
  interface Window {
    literatureViewer?: {
      apiBase: string | null;
      platform: string;
      selectDirectory(defaultPath?: string): Promise<string | null>;
      selectFile(defaultPath?: string): Promise<string | null>;
      openDataDirectory(): Promise<string>;
    };
  }
}

export {};

declare global {
  interface Window {
    literatureViewer?: {
      apiBaseUrl: string;
      isDesktop: true;
      platform: 'aix' | 'darwin' | 'freebsd' | 'linux' | 'openbsd' | 'sunos' | 'win32';
    };
  }
}

declare global {
  const __DEMO__: boolean;
  const __VERSION__: string;
}

/** Rename the product here. The manifest, icons and server have their own copy: see docs/deployment.md. */
export const PRODUCT = 'Plumb';
export const TAGLINE = 'Charts, markets, derivatives and portfolio in one fast workspace.';
/** Shown in Settings. The AGPL asks a public copy to offer its source, so set this before going live. */
export const REPOSITORY_URL = '';
export const VERSION: string = __VERSION__;

/** True in the self-contained demo build, which has no server, no live data and no service worker. */
export const DEMO: boolean = __DEMO__;

/** Where the optional server lives. Everything except accounts works without it. */
export const API_URL = '/api';

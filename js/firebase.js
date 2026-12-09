// Firebase initialisation (Realtime Database only; there is no login anywhere in this app).
// Config is injected at build time into js/env.js (see scripts/build.mjs).
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getDatabase, ref, onValue, set, update, remove, push, get, serverTimestamp, runTransaction,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

const REQUIRED = ['apiKey', 'databaseURL', 'projectId', 'appId'];
const config = (typeof window !== 'undefined' && window.__FIREBASE_CONFIG__) || {};

export const missingConfig = REQUIRED.filter((k) => !config[k]);
export const isConfigured = missingConfig.length === 0;

// The SDK records a WebSocket failure in localStorage and then starts every later
// visit with long-polling. One dropped socket (sleep, network switch) would make
// that permanent, so clear the flag and let each page load try WebSockets first.
// The SDK still falls back to long-polling by itself if WebSockets really fail.
try {
  localStorage.removeItem('firebase:previous_websocket_failure');
} catch {
  /* storage unavailable (private mode etc.): nothing to clear */
}

let app = null;
let db = null;
if (isConfigured) {
  app = initializeApp(config);
  db = getDatabase(app);
}

export { app, db };
export { ref, onValue, set, update, remove, push, get, serverTimestamp, runTransaction };

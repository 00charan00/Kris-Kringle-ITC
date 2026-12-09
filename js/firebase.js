// Firebase initialisation (Realtime Database only; there is no login anywhere in this app).
// Config is injected at build time into js/env.js (see scripts/build.mjs).
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getDatabase, ref, onValue, set, update, remove, push, get, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

const REQUIRED = ['apiKey', 'databaseURL', 'projectId', 'appId'];
const config = (typeof window !== 'undefined' && window.__FIREBASE_CONFIG__) || {};

export const missingConfig = REQUIRED.filter((k) => !config[k]);
export const isConfigured = missingConfig.length === 0;

let app = null;
let db = null;
if (isConfigured) {
  app = initializeApp(config);
  db = getDatabase(app);
}

export { app, db };
export { ref, onValue, set, update, remove, push, get, serverTimestamp };

// Unified database & auth layer backed by Firebase Auth + Cloud Firestore (v10 Modular SDK).
//
// Firestore collections used:
//   - users/{uid}             -> Role-based access profiles ({ uid, email, displayName, role, active })
//   - items/{itemId}          -> Food menu master list (purchase & selling prices)
//   - daily_logs/{YYYY-MM-DD} -> Daily purchase qty, sold parcels, expenses, notes
//   - settings/shop           -> Shop name, currency, UI preferences
//
// localStorage is retained ONLY for storing the user's firebaseConfig (if pasted via UI)
// and optional migration ("Push Local Data to Firebase") for data saved previously in Local Mode.

import { DEFAULT_FIREBASE_CONFIG } from './firebase-config.js';
import { DEFAULT_SETTINGS, SEED_ITEMS } from './seed-data.js';

const STORAGE_KEYS = {
  items: 'foodshop_items_v1',
  logs: 'foodshop_daily_logs_v1',
  settings: 'foodshop_settings_v1',
  firebaseConfig: 'foodshop_firebase_config_v1',
};

const FIREBASE_VERSION = '10.12.5';

function safeParse(json, fallback) {
  try {
    return json ? JSON.parse(json) : fallback;
  } catch {
    return fallback;
  }
}

export function isConfigValid(cfg) {
  return Boolean(cfg && typeof cfg === 'object' && cfg.apiKey && cfg.projectId && cfg.appId);
}

export function getSavedFirebaseConfig() {
  const fromStorage = safeParse(localStorage.getItem(STORAGE_KEYS.firebaseConfig), null);
  if (isConfigValid(fromStorage)) return fromStorage;
  if (isConfigValid(DEFAULT_FIREBASE_CONFIG)) return DEFAULT_FIREBASE_CONFIG;
  return null;
}

export function saveFirebaseConfig(cfg) {
  if (!cfg) {
    localStorage.removeItem(STORAGE_KEYS.firebaseConfig);
    return;
  }
  localStorage.setItem(STORAGE_KEYS.firebaseConfig, JSON.stringify(cfg));
}

export function clearSavedFirebaseConfig() {
  localStorage.removeItem(STORAGE_KEYS.firebaseConfig);
}

class ShopDatabase {
  constructor() {
    this.mode = 'unconfigured'; // 'firebase' | 'unconfigured'
    this.projectId = null;
    this.lastError = null;
    this.fb = null; // { app, appMod, auth, authMod, db, fs, cfg }
    this.authUnsub = null;
    this.currentUser = null; // Firebase Auth User
    this.currentProfile = null; // Firestore users/{uid} profile
  }

  /**
   * Initializes Firebase App + Auth + Firestore WITHOUT reading protected Firestore
   * documents yet (reads only happen after the user signs in).
   */
  async init() {
    this.lastError = null;
    const cfg = getSavedFirebaseConfig();

    if (!cfg) {
      this.mode = 'unconfigured';
      this.projectId = null;
      this.fb = null;
      return { mode: 'unconfigured', projectId: null };
    }

    try {
      await this._connectFirebase(cfg);
      this.mode = 'firebase';
      this.projectId = cfg.projectId;
      return { mode: 'firebase', projectId: cfg.projectId };
    } catch (err) {
      console.error('Firebase initialization failed:', err);
      this.mode = 'unconfigured';
      this.projectId = null;
      this.lastError = this.friendlyError(err);
      return { mode: 'unconfigured', projectId: null, error: this.lastError };
    }
  }

  friendlyError(err) {
    const code = err?.code || '';
    const msg = err?.message || String(err);

    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      return 'Invalid email or password.';
    }
    if (code === 'auth/invalid-email') {
      return 'Please enter a valid email address.';
    }
    if (code === 'auth/too-many-requests') {
      return 'Too many failed attempts. Please wait a moment and try again.';
    }
    if (code === 'auth/email-already-in-use') {
      return 'This email already has a Firebase Auth account. Add it by UID instead, or use a different email.';
    }
    if (code === 'auth/weak-password') {
      return 'Password must be at least 6 characters.';
    }
    if (code === 'auth/user-disabled') {
      return 'This account has been disabled in Firebase Authentication.';
    }
    if (code === 'auth/operation-not-allowed') {
      return 'Email/Password sign-in is not enabled yet. Enable it in Firebase Console → Authentication → Sign-in method.';
    }
    if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
      return 'Firestore permission denied. Check your firestore.rules and make sure this user has an active profile in users/{uid}.';
    }
    if (code === 'unavailable' || msg.includes('offline')) {
      return 'Could not reach Firebase. Check your internet connection and verify Firestore Database is created.';
    }
    return msg;
  }

  async _connectFirebase(cfg) {
    const [appMod, authMod, fsMod] = await Promise.all([
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`),
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-auth.js`),
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-firestore.js`),
    ]);

    const existingApps = appMod.getApps();
    const appName = `foodshop-${cfg.projectId}`;
    let app = existingApps.find((a) => a.name === appName);
    if (!app) {
      app = appMod.initializeApp(cfg, appName);
    }

    const auth = authMod.getAuth(app);
    const db = fsMod.getFirestore(app);
    this.fb = { app, appMod, auth, authMod, db, fs: fsMod, cfg };
  }

  async testConfigFormat(cfg) {
    if (!isConfigValid(cfg)) {
      throw new Error('Config must include at least apiKey, projectId, and appId.');
    }
    const appMod = await import(
      `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`
    );
    const authMod = await import(
      `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-auth.js`
    );
    const appName = `foodshop-test-${Date.now()}`;
    const app = appMod.initializeApp(cfg, appName);
    try {
      authMod.getAuth(app);
      return true;
    } finally {
      await appMod.deleteApp(app).catch(() => {});
    }
  }

  // -------------------- Authentication --------------------

  watchAuth(callback) {
    if (this.authUnsub) {
      this.authUnsub();
      this.authUnsub = null;
    }
    if (!this.fb) {
      callback(null);
      return;
    }
    this.authUnsub = this.fb.authMod.onAuthStateChanged(this.fb.auth, (user) => {
      this.currentUser = user || null;
      callback(user || null);
    });
  }

  async signIn(email, password) {
    if (!this.fb) throw new Error('Firebase is not configured yet.');
    const cred = await this.fb.authMod.signInWithEmailAndPassword(
      this.fb.auth,
      email.trim(),
      password
    );
    this.currentUser = cred.user;
    return cred.user;
  }

  async signOut() {
    this.currentProfile = null;
    this.currentUser = null;
    if (!this.fb) return;
    await this.fb.authMod.signOut(this.fb.auth);
  }

  async sendPasswordReset(email) {
    if (!this.fb) throw new Error('Firebase is not configured yet.');
    await this.fb.authMod.sendPasswordResetEmail(this.fb.auth, email.trim());
  }

  // -------------------- User Profiles & Roles --------------------

  async getUserProfile(uid) {
    if (!this.fb || !uid) return null;
    const { db, fs } = this.fb;
    const snap = await fs.getDoc(fs.doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return { uid, ...snap.data() };
  }

  async listUsers() {
    if (!this.fb) return [];
    const { db, fs } = this.fb;
    const snap = await fs.getDocs(fs.collection(db, 'users'));
    return snap.docs
      .map((d) => ({ uid: d.id, ...d.data() }))
      .sort((a, b) => {
        if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
        return String(a.email || a.displayName || '').localeCompare(
          String(b.email || b.displayName || '')
        );
      });
  }

  async saveUserProfile(uid, profile) {
    if (!this.fb || !uid) throw new Error('Valid user UID is required.');
    const { db, fs } = this.fb;
    const now = new Date().toISOString();
    const payload = {
      uid: String(uid).trim(),
      email: String(profile.email || '').trim().toLowerCase(),
      displayName: String(profile.displayName || '').trim(),
      role: profile.role === 'admin' ? 'admin' : 'user',
      active: profile.active !== false,
      updatedAt: now,
    };
    if (profile.createdAt) payload.createdAt = profile.createdAt;
    await fs.setDoc(fs.doc(db, 'users', payload.uid), payload, { merge: true });
    return payload;
  }

  async deleteUserProfile(uid) {
    if (!this.fb || !uid) return;
    const { db, fs } = this.fb;
    await fs.deleteDoc(fs.doc(db, 'users', uid));
  }

  /**
   * Creates a new Firebase Auth user (Email/Password) using a temporary secondary
   * Firebase app instance so the currently signed-in Admin is NOT signed out.
   */
  async createStaffUser({ email, password, displayName, role }) {
    if (!this.fb) throw new Error('Firebase is not connected.');
    const { appMod, authMod, cfg } = this.fb;

    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !password) {
      throw new Error('Email and password are required.');
    }

    const tempName = `foodshop-create-user-${Date.now()}`;
    const secondaryApp = appMod.initializeApp(cfg, tempName);
    try {
      const secondaryAuth = authMod.getAuth(secondaryApp);
      const cred = await authMod.createUserWithEmailAndPassword(
        secondaryAuth,
        cleanEmail,
        password
      );
      const newUid = cred.user.uid;
      await authMod.signOut(secondaryAuth).catch(() => {});

      // Save role profile using the PRIMARY Admin session
      const profile = await this.saveUserProfile(newUid, {
        uid: newUid,
        email: cleanEmail,
        displayName: String(displayName || '').trim() || cleanEmail.split('@')[0],
        role: role === 'admin' ? 'admin' : 'user',
        active: true,
        createdAt: new Date().toISOString(),
      });
      return profile;
    } finally {
      await appMod.deleteApp(secondaryApp).catch(() => {});
    }
  }

  // -------------------- Seed (Admin Only, Post-Login) --------------------

  async ensureSeededIfAdmin(isAdmin) {
    if (!this.fb || !isAdmin) return;
    const { db, fs } = this.fb;
    const snap = await fs.getDocs(fs.collection(db, 'items'));
    if (snap.empty) {
      const batch = fs.writeBatch(db);
      const now = new Date().toISOString();
      for (const item of SEED_ITEMS) {
        batch.set(fs.doc(db, 'items', item.id), { ...item, updatedAt: now });
      }
      batch.set(
        fs.doc(db, 'settings', 'shop'),
        { ...DEFAULT_SETTINGS, updatedAt: now },
        { merge: true }
      );
      await batch.commit();
    }
  }

  // -------------------- Settings --------------------

  async getSettings() {
    if (!this.fb) return { ...DEFAULT_SETTINGS };
    const { db, fs } = this.fb;
    const snap = await fs.getDoc(fs.doc(db, 'settings', 'shop'));
    if (snap.exists()) {
      return { ...DEFAULT_SETTINGS, ...snap.data() };
    }
    return { ...DEFAULT_SETTINGS };
  }

  async saveSettings(settings) {
    if (!this.fb) throw new Error('Firebase is not connected.');
    const payload = {
      ...DEFAULT_SETTINGS,
      ...settings,
      updatedAt: new Date().toISOString(),
    };
    const { db, fs } = this.fb;
    await fs.setDoc(fs.doc(db, 'settings', 'shop'), payload, { merge: true });
    return payload;
  }

  // -------------------- Items CRUD --------------------

  async getItems() {
    if (!this.fb) return [];
    const { db, fs } = this.fb;
    const snap = await fs.getDocs(fs.collection(db, 'items'));
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
  }

  async saveItem(item) {
    if (!this.fb) throw new Error('Firebase is not connected.');
    const payload = {
      ...item,
      purchaseUnitPrice: Number(item.purchaseUnitPrice) || 0,
      parcelQty: Math.max(1, Number(item.parcelQty) || 1),
      parcelSellPrice: Number(item.parcelSellPrice) || 0,
      sortOrder: Number(item.sortOrder) || 999,
      active: item.active !== false,
      updatedAt: new Date().toISOString(),
    };
    const { db, fs } = this.fb;
    await fs.setDoc(fs.doc(db, 'items', payload.id), payload, { merge: true });
    return payload;
  }

  async deleteItem(itemId) {
    if (!this.fb) throw new Error('Firebase is not connected.');
    const { db, fs } = this.fb;
    await fs.deleteDoc(fs.doc(db, 'items', itemId));
  }

  async resetItemsToSeed() {
    if (!this.fb) throw new Error('Firebase is not connected.');
    const now = new Date().toISOString();
    const { db, fs } = this.fb;
    const existing = await fs.getDocs(fs.collection(db, 'items'));
    const batch = fs.writeBatch(db);
    existing.forEach((docSnap) => batch.delete(docSnap.ref));
    for (const item of SEED_ITEMS) {
      batch.set(fs.doc(db, 'items', item.id), { ...item, updatedAt: now });
    }
    await batch.commit();
    return SEED_ITEMS.map((i) => ({ ...i }));
  }

  // -------------------- Daily Logs CRUD --------------------

  async getDailyLog(dateStr) {
    if (!this.fb) return null;
    const { db, fs } = this.fb;
    const snap = await fs.getDoc(fs.doc(db, 'daily_logs', dateStr));
    return snap.exists() ? { date: dateStr, ...snap.data() } : null;
  }

  async getAllLogs() {
    if (!this.fb) return [];
    const { db, fs } = this.fb;
    const snap = await fs.getDocs(fs.collection(db, 'daily_logs'));
    return snap.docs
      .map((d) => ({ date: d.id, ...d.data() }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  async saveDailyLog(dateStr, logData) {
    if (!this.fb) throw new Error('Firebase is not connected.');
    const payload = {
      date: dateStr,
      entries: Array.isArray(logData.entries) ? logData.entries : [],
      expenses: Array.isArray(logData.expenses) ? logData.expenses : [],
      notes: String(logData.notes || ''),
      updatedAt: new Date().toISOString(),
      updatedBy: this.currentProfile?.displayName || this.currentUser?.email || '',
    };
    const { db, fs } = this.fb;
    await fs.setDoc(fs.doc(db, 'daily_logs', dateStr), payload);
    return payload;
  }

  async deleteDailyLog(dateStr) {
    if (!this.fb) throw new Error('Firebase is not connected.');
    const { db, fs } = this.fb;
    await fs.deleteDoc(fs.doc(db, 'daily_logs', dateStr));
  }

  // -------------------- Optional Migration & Backup --------------------

  hasLegacyLocalData() {
    const logs = safeParse(localStorage.getItem(STORAGE_KEYS.logs), null);
    const items = safeParse(localStorage.getItem(STORAGE_KEYS.items), null);
    return Boolean(
      (logs && Object.keys(logs).length > 0) || (Array.isArray(items) && items.length > 0)
    );
  }

  async pushLocalToFirebase() {
    if (!this.fb) throw new Error('Connect to Firebase Firestore first.');
    const { db, fs } = this.fb;
    const localItems = safeParse(localStorage.getItem(STORAGE_KEYS.items), []);
    const localLogs = safeParse(localStorage.getItem(STORAGE_KEYS.logs), {});
    const localSettings = safeParse(localStorage.getItem(STORAGE_KEYS.settings), null);

    const batch = fs.writeBatch(db);
    let count = 0;

    if (localSettings) {
      batch.set(
        fs.doc(db, 'settings', 'shop'),
        { ...DEFAULT_SETTINGS, ...localSettings, updatedAt: new Date().toISOString() },
        { merge: true }
      );
      count++;
    }

    for (const item of localItems) {
      if (!item?.id) continue;
      batch.set(fs.doc(db, 'items', item.id), {
        ...item,
        updatedAt: new Date().toISOString(),
      });
      count++;
    }

    const logEntries = Object.entries(localLogs || {});
    if (count + logEntries.length <= 450) {
      for (const [dateStr, logData] of logEntries) {
        batch.set(fs.doc(db, 'daily_logs', dateStr), {
          ...logData,
          date: dateStr,
          updatedAt: logData.updatedAt || new Date().toISOString(),
        });
      }
      await batch.commit();
    } else {
      await batch.commit();
      for (let i = 0; i < logEntries.length; i += 400) {
        const chunk = logEntries.slice(i, i + 400);
        const logBatch = fs.writeBatch(db);
        for (const [dateStr, logData] of chunk) {
          logBatch.set(fs.doc(db, 'daily_logs', dateStr), {
            ...logData,
            date: dateStr,
            updatedAt: logData.updatedAt || new Date().toISOString(),
          });
        }
        await logBatch.commit();
      }
    }

    return { itemsSynced: localItems.length, logsSynced: logEntries.length };
  }

  async exportBackup() {
    const [settings, items, logs] = await Promise.all([
      this.getSettings(),
      this.getItems(),
      this.getAllLogs(),
    ]);
    return {
      app: 'food-shop-profit-tracker',
      version: 1,
      exportedAt: new Date().toISOString(),
      mode: this.mode,
      settings,
      items,
      logs,
    };
  }

  async importBackup(data) {
    if (!data || !Array.isArray(data.items) || !Array.isArray(data.logs)) {
      throw new Error('Invalid backup file format.');
    }
    if (data.settings) {
      await this.saveSettings(data.settings);
    }
    for (const item of data.items) {
      if (item.id && item.name) {
        await this.saveItem(item);
      }
    }
    for (const log of data.logs) {
      if (log.date) {
        await this.saveDailyLog(log.date, log);
      }
    }
    return { itemsImported: data.items.length, logsImported: data.logs.length };
  }
}

export const shopDB = new ShopDatabase();

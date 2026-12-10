import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import {
  getAuth,
  Auth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import { getDatabase, Database } from 'firebase/database';

export interface FirebaseClientBundle {
  app: FirebaseApp;
  auth: Auth;
  rtdb: Database | null;
  adminEmail: string;
  firebaseConfigured: boolean;
  databaseURL: string;
}

let cachedBundle: FirebaseClientBundle | null = null;
const googleProvider = new GoogleAuthProvider();

export async function initFirebaseClient(): Promise<FirebaseClientBundle> {
  if (cachedBundle) return cachedBundle;

  const res = await fetch('/api/config', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error('Failed to load /api/config from server.');
  }
  const data = (await res.json()) as {
    firebaseConfig: {
      apiKey: string;
      authDomain: string;
      databaseURL: string;
      projectId: string;
      storageBucket: string;
      messagingSenderId: string;
      appId: string;
      measurementId?: string;
    };
    adminEmail: string;
    firebaseConfigured: boolean;
  };

  if (!data.firebaseConfig?.apiKey) {
    throw new Error(
      'Server /api/config returned missing apiKey. Set FIREBASE_CONFIG and FIREBASE_DATABASE_URL in environment variables.'
    );
  }

  const app = getApps().length ? getApp() : initializeApp(data.firebaseConfig);
  const auth = getAuth(app);
  const rtdb = data.firebaseConfig.databaseURL
    ? getDatabase(app, data.firebaseConfig.databaseURL)
    : null;

  cachedBundle = {
    app,
    auth,
    rtdb,
    adminEmail: data.adminEmail || 'noprime2008@gmail.com',
    firebaseConfigured: Boolean(data.firebaseConfigured && rtdb),
    databaseURL: data.firebaseConfig.databaseURL || '',
  };

  return cachedBundle;
}

export async function loginWithGoogle(auth: Auth) {
  return signInWithPopup(auth, googleProvider);
}

export async function loginWithEmail(auth: Auth, email: string, password: string) {
  return signInWithEmailAndPassword(auth, email, password);
}

export async function logoutAdmin(auth: Auth) {
  return signOut(auth);
}

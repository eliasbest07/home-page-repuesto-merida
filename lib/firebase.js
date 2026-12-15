import { initializeApp, getApps } from 'firebase/app'
import { getDatabase } from 'firebase/database'
import { getFirestore } from 'firebase/firestore'
import { getStorage } from 'firebase/storage'
import { getAuth } from 'firebase/auth'
import { firebaseConfig } from './firebaseConfig'


const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0]

export const rtdb    = getDatabase(app)
export const firestore = getFirestore(app)
export const storage = getStorage(app)
export const auth    = getAuth(app)
// alias legacy
export const db = rtdb
export default app

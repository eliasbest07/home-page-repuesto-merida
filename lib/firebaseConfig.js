// Configuración pública del proyecto web de Firebase (no es un secreto: viaja
// en el bundle). Vive aparte para que quien solo necesita Firestore, como el
// contador de QR, no cargue también Realtime Database, Storage y Auth.
export const firebaseConfig = {
  apiKey: 'AIzaSyDHuOCIJToHntWd4zh4BpC_o7ja15gi4Z0',
  authDomain: 'repuestos-merida.firebaseapp.com',
  databaseURL: 'https://repuestos-merida-default-rtdb.firebaseio.com',
  projectId: 'repuestos-merida',
  storageBucket: 'repuestos-merida.appspot.com',
  messagingSenderId: '348607426054',
  appId: '1:348607426054:web:003f8656980e92ca1b1d87',
  measurementId: 'G-DPYXKDGBY2',
}

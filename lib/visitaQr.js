// Contador de entradas por QR del evento de motos (dic-2026).
// Volantes y pendones apuntan a repuestosmerida.app/#1, #2 y #3. La página no
// cambia: se guarda la visita en Firestore (`visitas_qr`) y se quita el #.
// Sin datos personales: solo número de QR, plataforma y hora del servidor.

export const COLECCION_VISITAS_QR = 'visitas_qr'
export const QRS_VALIDOS = [1, 2, 3]
export const PLATAFORMAS = ['android', 'ios', 'otro']

/** "#2" → 2. Cualquier otra cosa (#contacto, #12, #2a, vacío) → null. */
export function qrDesdeHash(hash) {
  const m = /^#([0-9])$/.exec(String(hash || '').trim())
  if (!m) return null
  const n = Number(m[1])
  return QRS_VALIDOS.includes(n) ? n : null
}

/**
 * Android, iPhone/iPad o lo demás. El iPad moderno se presenta como Mac:
 * se le reconoce por la pantalla táctil.
 */
export function plataformaDesdeAgente(userAgent, maxTouchPoints = 0) {
  const ua = String(userAgent || '')
  if (/android/i.test(ua)) return 'android'
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios'
  if (/macintosh/i.test(ua) && Number(maxTouchPoints) > 1) return 'ios'
  return 'otro'
}

/** Documento que se guarda. `creadoEn` es el serverTimestamp() del SDK. */
export function visitaQr({ qr, plataforma, creadoEn }) {
  return { qr, plataforma, creado_en: creadoEn }
}

/** La dirección sin el #, conservando ruta y parámetros. */
export function direccionSinHash(location) {
  return `${location.pathname || '/'}${location.search || ''}`
}

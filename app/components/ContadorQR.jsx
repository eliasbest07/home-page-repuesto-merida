'use client'

import { useEffect } from 'react'
import {
  COLECCION_VISITAS_QR,
  direccionSinHash,
  plataformaDesdeAgente,
  qrDesdeHash,
  visitaQr,
} from '@/lib/visitaQr'

/**
 * Cuenta las entradas por los QR del evento (repuestosmerida.app/#1, #2, #3).
 * No pinta nada. Si la dirección trae uno de esos números: quita el # de la
 * barra (así recargar no cuenta dos veces) y guarda la visita. Firestore se
 * carga solo en ese caso; el resto de visitantes no descarga nada extra.
 */
export default function ContadorQR() {
  useEffect(() => {
    const { location, history, navigator } = window
    if (location.pathname !== '/') return
    const qr = qrDesdeHash(location.hash)
    if (!qr) return

    history.replaceState(history.state, '', direccionSinHash(location))
    const plataforma = plataformaDesdeAgente(navigator.userAgent, navigator.maxTouchPoints)

    ;(async () => {
      try {
        const [{ initializeApp, getApps }, firestoreSdk, { firebaseConfig }] = await Promise.all([
          import('firebase/app'),
          import('firebase/firestore'),
          import('@/lib/firebaseConfig'),
        ])
        const { getFirestore, collection, addDoc, serverTimestamp } = firestoreSdk
        const app = getApps()[0] || initializeApp(firebaseConfig)
        await addDoc(
          collection(getFirestore(app), COLECCION_VISITAS_QR),
          visitaQr({ qr, plataforma, creadoEn: serverTimestamp() }),
        )
      } catch (error) {
        // Contar nunca debe estorbar a quien entra a la página.
        console.warn('[visitas_qr] no se registró la visita:', error?.code || error?.message || error)
      }
    })()
  }, [])

  return null
}

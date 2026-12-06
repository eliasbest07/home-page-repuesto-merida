'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { saveSession } from '@/lib/rifaSession'
import { auth } from '@/lib/firebase'
import { signInWithCustomToken } from 'firebase/auth'
import { DESTINO_REGISTRO } from '@/app/registro/PedirEnlace'

// En la web solo quedan el registro y la verificación de cédula: el enlace del
// Oso siempre termina ahí, aunque traiga como destino una página que ya no existe.
function safeRedirect(value) {
  if (!value || typeof value !== 'string') return DESTINO_REGISTRO
  if (!value.startsWith('/registro/')) return DESTINO_REGISTRO
  return value
}

export default function MagicPage() {
  return (
    <Suspense fallback={<Estado texto="Validando enlace…" />}>
      <MagicInner />
    </Suspense>
  )
}

function MagicInner() {
  const router = useRouter()
  const params = useSearchParams()
  const [error, setError] = useState(null)
  const ran = useRef(false)

  useEffect(() => {
    if (ran.current) return
    ran.current = true
    ;(async () => {
      let pendingClaim = null
      try {
        const token = params.get('token')
        if (!token) throw new Error('Enlace inválido.')
        let googleIdToken = ''
        try {
          const pending = JSON.parse(localStorage.getItem('login_google_pending') || '{}')
          if (
            pending?.idToken
            && pending?.uid
            && Date.now() < Number(pending.expiresAt || 0)
            && (!auth.currentUser || auth.currentUser.uid === pending.uid)
          ) {
            googleIdToken = pending?.idToken || ''
          }
        } catch {}

        const res = await fetch('/api/auth/magic', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, googleIdToken }),
        })
        const data = await res.json()
        if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo validar el enlace.')
        if (!data.firebaseCustomToken || !data.canonical_uid) {
          throw new Error('El servidor no devolvió una identidad Firebase válida.')
        }
        pendingClaim = { token, claim: data.magic_claim }
        const firebaseSession = await signInWithCustomToken(auth, data.firebaseCustomToken)
        if (firebaseSession.user.uid !== data.canonical_uid) {
          throw new Error('La identidad Firebase no coincide con la sesión de WhatsApp.')
        }
        const firebaseIdToken = await firebaseSession.user.getIdToken()
        const completeResponse = await fetch('/api/auth/magic/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token,
            claim: data.magic_claim,
            firebaseIdToken,
            canonicalUid: data.canonical_uid,
          }),
        })
        const completeData = await completeResponse.json().catch(() => ({}))
        if (!completeResponse.ok || !completeData.ok) {
          throw new Error(completeData.error || 'No se pudo confirmar la sesión.')
        }
        pendingClaim = null

        saveSession({
          telefono: data.telefono,
          canonical_uid: data.canonical_uid,
          realtime_uid: data.realtime_uid || data.canonical_uid,
          perfil: data.perfil,
          prefill: data.prefill || null,
          rifas_vendedor: data.rifas_vendedor || [],
          token: data.token,
          expiresAt: data.expiresAt,
        })

        // Destino: el guardado por el botón «Regístrate por WhatsApp» manda; el
        // del magic_link es respaldo. Los dos se limitan a /registro.
        let saved = null
        try { saved = localStorage.getItem('login_redirect') } catch {}
        const dest = safeRedirect(saved || data.redirect)
        try { localStorage.removeItem('login_redirect') } catch {}
        try { localStorage.removeItem('login_google_pending') } catch {}

        // Si no tiene perfil, primero registro (conservando el destino final).
        if (!data.perfil) {
          router.replace(`/registro?redirect=${encodeURIComponent(dest)}`)
        } else {
          router.replace(dest)
        }
      } catch (e) {
        if (pendingClaim?.token && pendingClaim?.claim) {
          fetch('/api/auth/magic', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(pendingClaim),
          }).catch(() => {})
        }
        const code = String(e?.code || e?.message || '')
        if (code.includes('auth/requests-from-referer-')) {
          setError('Este dominio de prueba no está autorizado en Firebase. El enlace no se consumió; inténtalo desde el sitio oficial.')
        } else if (code.includes('auth/')) {
          setError('Firebase no pudo completar la sesión. El enlace no se consumió; intenta nuevamente.')
        } else {
          setError(e?.message || 'No se pudo iniciar sesión.')
        }
      }
    })()
  }, [params, router])

  if (error) {
    return (
      <Estado
        texto={error}
        error
        extra={
          <Link href="/registro" className="mt-4 inline-block text-sm font-semibold text-green-600 hover:text-green-700">
            Pedir otro enlace por WhatsApp
          </Link>
        }
      />
    )
  }
  return <Estado texto="Iniciando tu sesión…" />
}

function Estado({ texto, error, extra }) {
  return (
    <div className="min-h-screen bg-gradient-to-br from-yellow-50 via-white to-emerald-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-3xl shadow-xl p-8 border border-gray-100 text-center">
        {!error && (
          <svg className="w-8 h-8 animate-spin mx-auto mb-4 text-emerald-500" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="4" />
            <path d="M4 12a8 8 0 018-8" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
          </svg>
        )}
        <p className={`text-sm font-semibold ${error ? 'text-red-600' : 'text-gray-700'}`}>{texto}</p>
        {extra}
      </div>
    </div>
  )
}

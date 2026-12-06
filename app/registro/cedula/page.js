'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { onValue, ref as dbRef } from 'firebase/database'
import { rtdb } from '@/lib/firebase'
import { clearSession, ensureSession, saveSession } from '@/lib/rifaSession'
import { formatFileSize, MAX_SOURCE_IMAGE_SIZE, prepareImageForUpload } from '@/lib/imageCompression'
import { AI_VERIFICATION_CONSENT_VERSION } from '@/lib/legalConfig'
import { hasVerifiedDocument } from '@/lib/identityVerificationPolicy'
import PedirEnlace from '../PedirEnlace'

// Último paso del registro por WhatsApp: verificar la cédula con dos fotos.
// Es la misma verificación que tenía /usuario/opciones (Gemini, vía
// /api/usuario/verificacion-cedula), sin el resto de ese panel.

function filePreview(file, setter) {
  if (!file) {
    setter('')
    return undefined
  }
  const url = URL.createObjectURL(file)
  setter(url)
  return () => URL.revokeObjectURL(url)
}

export default function VerificarCedulaPage() {
  const router = useRouter()
  const [session, setSession] = useState(null)
  const [sinSesion, setSinSesion] = useState(false)
  const [realtimeProfile, setRealtimeProfile] = useState(null)
  const [cedulaFoto, setCedulaFoto] = useState(null)
  const [selfieCedula, setSelfieCedula] = useState(null)
  const [cedulaPreview, setCedulaPreview] = useState('')
  const [selfiePreview, setSelfiePreview] = useState('')
  const [aiVerificationAccepted, setAiVerificationAccepted] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    ensureSession().then((current) => {
      if (cancelled) return
      if (!current?.telefono) { setSinSesion(true); return }
      if (!current.perfil) { router.replace('/registro'); return }
      setSession(current)
    })
    return () => { cancelled = true }
  }, [router])

  useEffect(() => filePreview(cedulaFoto, setCedulaPreview), [cedulaFoto])
  useEffect(() => filePreview(selfieCedula, setSelfiePreview), [selfieCedula])

  // EN VIVO: el perfil privado del UID canónico en Realtime DB. Ahí se escribe
  // la cédula al aprobarse (también si la verifica el Oso por WhatsApp), así
  // que la página se entera sin recargar.
  useEffect(() => {
    const uid = session?.canonical_uid
      || session?.realtime_uid
      || session?.perfil?.uid
      || session?.prefill?.uid
    if (!uid) return undefined
    const off = onValue(dbRef(rtdb, `users/${uid}`), (snap) => {
      const value = snap.val()
      if (!value || typeof value !== 'object') return
      setRealtimeProfile((current) => ({ ...(current || {}), ...value }))
    })
    return () => { try { off() } catch {} }
  }, [session])

  const perfil = { ...(session?.perfil || session?.prefill || {}), ...(realtimeProfile || {}) }
  const cedula = String(perfil?.cedula || '').trim()
  const verificada = hasVerifiedDocument(perfil)

  function salir() {
    clearSession()
    setSession(null)
    setSinSesion(true)
  }

  async function selectImage(event, setter) {
    const file = event.target.files?.[0]
    event.target.value = ''
    setError('')
    setMessage('')
    if (!file) {
      setter(null)
      return
    }
    if (!file.type.startsWith('image/') || file.size > MAX_SOURCE_IMAGE_SIZE) {
      setError(`Selecciona una imagen válida de hasta ${formatFileSize(MAX_SOURCE_IMAGE_SIZE)}.`)
      return
    }

    setPreparing(true)
    try {
      // El peso se prioriza, no se exige: se sube la foto lo más liviana posible
      // y la cota real la pone el servidor (rechaza más de 5 MB).
      setter(await prepareImageForUpload(file))
    } catch (compressionError) {
      setError(compressionError?.message || 'No se pudo preparar la imagen.')
    } finally {
      setPreparing(false)
    }
  }

  async function submitCedula(event) {
    event.preventDefault()
    setError('')
    setMessage('')

    if (!session?.token) {
      setError('Tu sesión venció. Pide un enlace nuevo al Oso por WhatsApp.')
      return
    }
    if (!cedulaFoto || !selfieCedula) {
      setError('Sube la foto de la cédula y una selfie con la cédula.')
      return
    }
    if (!aiVerificationAccepted) {
      setError('Debes autorizar expresamente el análisis de las fotos con Google Gemini.')
      return
    }

    setSending(true)
    try {
      const form = new FormData()
      form.append('cedula_foto', cedulaFoto)
      form.append('selfie_cedula', selfieCedula)
      form.append('consent_accepted', 'true')
      form.append('consent_version', AI_VERIFICATION_CONSENT_VERSION)

      const res = await fetch('/api/usuario/verificacion-cedula', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.token}` },
        body: form,
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo verificar la cédula.')

      const nextSession = {
        ...session,
        perfil: {
          ...(session.perfil || session.prefill || {}),
          cedula: data.cedula,
          cedula_estado: data.estado,
        },
        prefill: null,
      }
      saveSession(nextSession)
      setSession(nextSession)
      setCedulaFoto(null)
      setSelfieCedula(null)
      setAiVerificationAccepted(false)
      setMessage(`Cédula verificada. Terminada en ${String(data.cedula || '').slice(-4)}.`)
    } catch (err) {
      setError(err.message || 'No se pudo verificar la cédula.')
    } finally {
      setSending(false)
    }
  }

  if (sinSesion) {
    return <PedirEnlace aviso="Para verificar tu cédula primero abre el enlace que te manda el Oso por WhatsApp." />
  }

  if (!session) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <span className="h-8 w-8 animate-spin rounded-full border-2 border-yellow-400/30 border-t-yellow-400" />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-yellow-50 via-white to-emerald-50">
      <nav className="bg-gray-900 h-14 flex items-center justify-between px-4 shadow-lg">
        <Link href="/" className="text-gray-400 hover:text-white text-sm">← Inicio</Link>
        <button type="button" onClick={salir} className="text-gray-400 hover:text-white text-sm">Salir</button>
      </nav>

      <main className="flex items-center justify-center p-4 py-8">
        <section className="w-full max-w-md rounded-3xl border border-gray-100 bg-white p-6 shadow-xl sm:p-8">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-600">Registro por WhatsApp</p>
          <h1 className="mt-2 font-brand text-2xl text-gray-900">Verifica tu cédula</h1>
          <p className="mt-1 text-xs text-gray-500">📱 {session.telefono}</p>

          {verificada ? (
            <div className="mt-5">
              <div className="rounded-xl border border-green-200 bg-green-50 px-4 py-4">
                <p className="text-sm font-extrabold text-green-800">Cédula verificada</p>
                <p className="mt-1 text-sm text-green-700">
                  {cedula ? `Terminada en ${cedula.replace(/\D/g, '').slice(-4)}. ` : ''}
                  Tu número de WhatsApp ya quedó registrado y verificado.
                </p>
              </div>
              <Link
                href="/"
                className="mt-4 inline-flex h-12 w-full items-center justify-center rounded-xl bg-gray-950 px-4 text-sm font-extrabold text-yellow-400 transition hover:bg-gray-800"
              >
                Ver cómo usar la app
              </Link>
            </div>
          ) : (
            <>
              <p className="mt-3 text-sm leading-relaxed text-gray-600">
                Toma una foto a tu cédula y otra sosteniendo la cédula donde se vea tu cara.
              </p>
              <p className="mt-3 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs leading-relaxed text-blue-900">
                Este proceso usa Google Gemini: las dos fotos se envían al proveedor de IA para
                leer la cédula y comprobar que la persona aparece sosteniéndola. El resultado puede
                aprobar o rechazar inicialmente la verificación. Puedes pedir revisión humana y
                consultar más detalles en la{' '}
                <Link href="/politica-privacidad" className="font-bold underline">
                  Política de Privacidad
                </Link>
                .
              </p>
              <p className="mt-2 text-xs leading-relaxed text-gray-500">
                Las imágenes también se conservan en Firebase Storage privado como respaldo de la
                verificación y para revisión administrativa. No se publican ni generan una URL
                pública.
              </p>

              <form onSubmit={submitCedula} className="mt-5 grid gap-4">
                <PhotoInput
                  label="Foto de la cédula"
                  preview={cedulaPreview}
                  placeholder="/placeholder-cedula.png"
                  onChange={(event) => selectImage(event, setCedulaFoto)}
                />
                <PhotoInput
                  label="Selfie con la cédula"
                  preview={selfiePreview}
                  placeholder="/placeholder-selfie-cedula.png"
                  onChange={(event) => selectImage(event, setSelfieCedula)}
                />

                <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs leading-relaxed text-gray-700">
                  <input
                    type="checkbox"
                    checked={aiVerificationAccepted}
                    onChange={(event) => setAiVerificationAccepted(event.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-gray-950"
                  />
                  <span>
                    Autorizo que mis dos fotos se envíen a Google Gemini y se conserven en
                    almacenamiento privado para verificar mi cédula y edad, según la{' '}
                    <Link href="/politica-privacidad" target="_blank" className="font-bold underline">
                      Política de Privacidad
                    </Link>
                    .
                  </span>
                </label>

                {error && <p className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
                {message && <p className="rounded-xl border border-green-100 bg-green-50 px-4 py-3 text-sm font-semibold text-green-700">{message}</p>}

                <button
                  type="submit"
                  disabled={sending || preparing || !aiVerificationAccepted}
                  className="inline-flex h-12 items-center justify-center rounded-xl bg-gray-950 px-4 text-sm font-extrabold text-yellow-400 transition hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {preparing ? 'Preparando fotos...' : sending ? 'Verificando fotos...' : 'Enviar fotos para verificar'}
                </button>
              </form>
            </>
          )}
        </section>
      </main>
    </div>
  )
}

function PhotoInput({ label, preview, placeholder, onChange }) {
  return (
    <label className="block cursor-pointer rounded-xl border border-gray-200 bg-gray-50 p-3">
      <span className="block text-sm font-extrabold text-gray-900">{label}</span>
      <span className="mt-3 flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg border border-dashed border-gray-300 bg-white">
        <Image
          src={preview || placeholder}
          alt=""
          width={480}
          height={360}
          unoptimized
          className="h-full w-full object-cover"
        />
      </span>
      <span className="mt-2 block text-center text-xs font-semibold text-gray-500">
        Toca para seleccionar foto
      </span>
      <input type="file" accept="image/jpeg,image/png,image/webp" onChange={onChange} className="hidden" />
    </label>
  )
}

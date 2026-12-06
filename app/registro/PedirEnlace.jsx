'use client'

import Image from 'next/image'
import Link from 'next/link'

// WhatsApp oficial del bot (donde el Oso escucha y responde el enlace).
const WA_OFICIAL = '584123375417'

// El mismo texto que mandaba /login con origen «Registro»: es el que el Oso ya
// reconoce para responder con el enlace mágico.
const MENSAJE = 'Hola Oso, quiero iniciar sesión en Repuestos Mérida desde Registro. Mándame el link, por favor.'

export const DESTINO_REGISTRO = '/registro/cedula'

// La web ya no tiene inicio de sesión: la única puerta es este botón, que pide
// al Oso el enlace por WhatsApp. Al abrirlo, /auth/magic deja la sesión y lleva
// a /registro (si falta el perfil) y luego a verificar la cédula.
export default function PedirEnlace({ aviso }) {
  return (
    <div className="min-h-screen bg-gradient-to-br from-yellow-50 via-white to-emerald-50 flex flex-col">
      <nav className="bg-gray-900 h-14 flex items-center px-4 shadow-lg">
        <Link href="/" className="text-gray-400 hover:text-white text-sm">← Inicio</Link>
      </nav>

      <main className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-xl p-6 sm:p-8 border border-gray-100">
          <div className="flex flex-col items-center text-center mb-6">
            <Image src="/iconorm.png" alt="Repuestos Mérida" width={80} height={80} className="rounded-2xl shadow-md mb-3" />
            <h1 className="text-2xl sm:text-3xl font-brand text-gray-900">Regístrate y verifica tu cédula</h1>
            <p className="text-sm text-gray-500 mt-2">
              Te registras con tu número de WhatsApp: el Oso te manda un enlace, completas tu perfil
              y subes la foto de tu cédula para verificarla.
            </p>
          </div>

          {aviso && (
            <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
              {aviso}
            </p>
          )}

          <ol className="mb-5 space-y-2 text-sm text-gray-700">
            <li><span className="font-bold">1.</span> Toca el botón y envía el mensaje que se abre en WhatsApp.</li>
            <li><span className="font-bold">2.</span> Abre el enlace que te responde el Oso.</li>
            <li><span className="font-bold">3.</span> Completa tu perfil y verifica tu cédula con dos fotos.</li>
          </ol>

          <a
            href={`https://wa.me/${WA_OFICIAL}?text=${encodeURIComponent(MENSAJE)}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => { try { localStorage.setItem('login_redirect', DESTINO_REGISTRO) } catch {} }}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-green-600 px-4 py-3 font-semibold text-white transition hover:bg-green-500"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M.057 24l1.687-6.163a11.867 11.867 0 01-1.587-5.945C.16 5.335 5.495 0 12.05 0a11.82 11.82 0 018.413 3.488 11.82 11.82 0 013.48 8.414c-.003 6.557-5.338 11.892-11.893 11.892a11.9 11.9 0 01-5.688-1.448L.057 24zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884a9.86 9.86 0 001.51 5.26l-.999 3.648 3.978-1.207zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.247-.694.247-1.289.173-1.413z" />
            </svg>
            Regístrate por WhatsApp
          </a>
          <p className="mt-3 text-center text-xs text-gray-500">
            Si ya tienes el enlace del Oso, ábrelo desde este mismo teléfono.
          </p>
        </div>
      </main>
    </div>
  )
}

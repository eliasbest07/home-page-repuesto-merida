// Botones de Google Play y App Store. Los usan la portada, el blog y la guía.

export const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.btmstudio.rep_merida'
export const APP_STORE_URL = 'https://apps.apple.com/app/id6783600411'

function IconoPlay() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5 shrink-0" fill="currentColor">
      <path d="M4.2 2.6a1.3 1.3 0 0 0-.7 1.2v16.4c0 .5.3 1 .7 1.2l9.3-9.4-9.3-9.4Zm10.5 10.6 2.4 2.4-10.9 6.2 8.5-8.6Zm3.7-3.2 2.7 1.5c.9.5.9 1.8 0 2.4l-2.8 1.6-2.7-2.7 2.8-2.8ZM6.2 2.2l10.9 6.2-2.4 2.4-8.5-8.6Z" />
    </svg>
  )
}

function IconoApple() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5 shrink-0" fill="currentColor">
      <path d="M16.4 12.6c0-2.4 2-3.6 2.1-3.7-1.2-1.7-3-1.9-3.6-2-1.5-.2-3 .9-3.8.9-.8 0-2-.9-3.3-.9-1.7 0-3.3 1-4.2 2.5-1.8 3.1-.5 7.7 1.3 10.2.9 1.2 1.9 2.6 3.2 2.6 1.3-.1 1.8-.8 3.3-.8 1.6 0 2 .8 3.4.8 1.4 0 2.3-1.3 3.1-2.5 1-1.4 1.4-2.8 1.4-2.9 0 0-2.9-1.1-2.9-4.2ZM13.9 5.3c.7-.9 1.2-2 1-3.2-1 0-2.3.7-3 1.6-.7.8-1.2 2-1.1 3.1 1.2.1 2.3-.6 3.1-1.5Z" />
    </svg>
  )
}

export default function BotonesTiendas({ oscuro = false }) {
  const principal = oscuro
    ? 'bg-brand-yellow text-gray-950 hover:bg-brand-yellow-h'
    : 'bg-gray-950 text-white hover:bg-gray-800'
  const secundario = oscuro
    ? 'border-white/70 text-white hover:bg-white/10'
    : 'border-gray-950 text-gray-950 hover:bg-gray-950/5'
  return (
    <div className="flex flex-col gap-3 sm:flex-row">
      <a
        href={PLAY_URL}
        className={`inline-flex min-h-12 items-center justify-center gap-2.5 rounded-xl px-5 font-semibold transition-colors ${principal}`}
      >
        <IconoPlay />
        Descargar en Google Play
      </a>
      <a
        href={APP_STORE_URL}
        className={`inline-flex min-h-12 items-center justify-center gap-2.5 rounded-xl border-2 px-5 font-semibold transition-colors ${secundario}`}
      >
        <IconoApple />
        Descargar en App Store
      </a>
    </div>
  )
}

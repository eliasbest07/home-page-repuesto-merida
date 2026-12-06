// El registro por WhatsApp y la verificación de cédula son pasos con sesión:
// se usan, pero no tienen nada que buscar en Google.
const NOINDEX_HEADERS = ['/api/:path*', '/auth/:path*', '/registro', '/registro/:path*']

// La web ahora es una sola landing que enseña a usar la app. Las páginas que
// había antes redirigen a la guía más cercana (o al inicio), para no romper
// enlaces compartidos ni perder lo que Google ya tenía indexado.
const REDIRECCIONES_A_LA_GUIA = [
  // Del blog solo se quitaron los artículos de la Plaza web y del club/bingo;
  // el resto del blog y /guia-repuesto siguen publicados.
  ['/blog/como-usar-plaza-repuestos-merida', '/#plaza'],
  ['/blog/bingo-confianza-club-andino', '/'],
  ['/blog/beneficios-club-andino', '/'],
  ['/rio-albarregas', '/'],
  ['/rifa', '/'],
  ['/rifa/:path*', '/'],
  ['/rifas', '/'],
  ['/bingo', '/'],
  ['/bingo/:path*', '/'],
  ['/piedra-papel-tijera', '/'],
  ['/plaza', '/#plaza'],
  ['/plaza/:path*', '/#plaza'],
  ['/anuncio/:path*', '/#plaza'],
  ['/solicitados', '/#pedir'],
  ['/repuesto/:path*', '/#buscar'],
  ['/mapa', '/#mapa'],
  ['/directorio', '/#mapa'],
  ['/configurador', '/#mi-carro'],
  ['/configurador/:path*', '/#mi-carro'],
  ['/login', '/#cuenta'],
  ['/usuario/:path*', '/#cuenta'],
]

// De la cuenta web solo queda el registro por WhatsApp (sin inicio de sesión)
// para verificar la cédula. Los enlaces viejos de verificación llevan ahí.
// Temporales, por si ese paso cambia de lugar.
const REDIRECCIONES_A_LA_CEDULA = [
  ['/verificacion', '/registro/cedula'],
  ['/verificacion/:path*', '/registro/cedula'],
  ['/usuario/opciones', '/registro/cedula'],
]

const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Content-Security-Policy', value: "default-src 'self'; img-src 'self' data: https: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://*.firebaseio.com https://*.googleapis.com https://*.gstatic.com https://apis.google.com https://*.googlesyndication.com https://*.doubleclick.net https://*.adtrafficquality.google; connect-src 'self' https: wss: blob:; media-src 'self' https://firebasestorage.googleapis.com https://storage.googleapis.com; worker-src blob: 'self'; frame-src 'self' https://*.firebaseio.com https://*.firebaseapp.com https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com https://*.adtrafficquality.google; frame-ancestors 'self'; base-uri 'self'; form-action 'self'" },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload' },
]

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['three', '@react-three/fiber', '@react-three/drei'],
  serverExternalPackages: ['firebase-admin'],
  images: {
    unoptimized: true,
    remotePatterns: [
      { protocol: 'https', hostname: '**' },
      { protocol: 'http', hostname: '**' },
    ],
  },
  async redirects() {
    return [
      ...REDIRECCIONES_A_LA_CEDULA.map(([source, destination]) => ({
        source,
        destination,
        permanent: false,
      })),
      ...REDIRECCIONES_A_LA_GUIA.map(([source, destination]) => ({
        source,
        destination,
        permanent: true,
      })),
    ]
  },
  async headers() {
    return [
      ...NOINDEX_HEADERS.map((source) => ({
        source,
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' }],
      })),
      {
        source: '/(.*)',
        headers: SECURITY_HEADERS,
      },
    ]
  },
}

module.exports = nextConfig

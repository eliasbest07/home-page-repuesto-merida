// Conteo de entradas por los QR del evento de motos (colección visitas_qr).
// Solo lee, con el SDK Admin (las reglas no dejan leer desde la página).
//
//   pnpm count:visitas-qr                 → todo
//   pnpm count:visitas-qr -- --desde 2026-12-20 --hasta 2026-12-22
//   (fechas en hora de Caracas; --hasta incluye el día completo)
import { applicationDefault, cert, initializeApp } from 'firebase-admin/app'
import { getFirestore, Timestamp } from 'firebase-admin/firestore'

const QRS = { 1: 'volantes', 2: 'pendón tipo 1', 3: 'pendón tipo 2' }
const PLATAFORMAS = { android: 'Android', ios: 'iPhone', otro: 'Otro' }

const arg = (nombre) => {
  const i = process.argv.indexOf(`--${nombre}`)
  return i > 0 ? process.argv[i + 1] : ''
}
const caracas = (fecha, finDelDia = false) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error(`fecha inválida: ${fecha} (usa AAAA-MM-DD)`)
  return Timestamp.fromDate(new Date(`${fecha}T${finDelDia ? '23:59:59.999' : '00:00:00'}-04:00`))
}

const credencial = process.env.FIREBASE_SERVICE_ACCOUNT_JSON
  ? cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON))
  : applicationDefault()
const db = getFirestore(initializeApp({ credential: credencial, projectId: process.env.FIREBASE_ADMIN_PROJECT_ID || 'repuestos-merida' }))

let base = db.collection('visitas_qr')
const desde = arg('desde')
const hasta = arg('hasta')
if (desde) base = base.where('creado_en', '>=', caracas(desde))
if (hasta) base = base.where('creado_en', '<=', caracas(hasta, true))

const encabezado = `Visitas por QR${desde || hasta ? ` (${desde || 'inicio'} → ${hasta || 'hoy'}, hora de Caracas)` : ''}`
const fila = (qr, nombre, n, detalle) => `  #${qr} ${nombre.padEnd(14)} ${String(n).padStart(5)}   (${detalle.join(', ')})`

if (desde || hasta) {
  // Con rango de fechas se bajan las visitas y se cuentan aquí: filtrar por
  // fecha y por qr/plataforma a la vez pediría índices compuestos nuevos.
  // Una lectura por visita; para un evento son cientos, no millones.
  const visitas = (await base.get()).docs.map((d) => d.data())
  console.log(encabezado)
  for (const [qr, nombre] of Object.entries(QRS)) {
    const delQr = visitas.filter((v) => v.qr === Number(qr))
    const detalle = Object.entries(PLATAFORMAS).map(([clave, etiqueta]) => `${etiqueta} ${delQr.filter((v) => v.plataforma === clave).length}`)
    console.log(fila(qr, nombre, delQr.length, detalle))
  }
  console.log(`  ${'Total'.padEnd(17)} ${String(visitas.length).padStart(5)}`)
} else {
  // count() cobra una lectura por cada 1000 documentos contados.
  const contar = async (consulta) => (await consulta.count().get()).data().count
  console.log(encabezado)
  for (const [qr, nombre] of Object.entries(QRS)) {
    const porQr = base.where('qr', '==', Number(qr))
    const detalle = []
    for (const [clave, etiqueta] of Object.entries(PLATAFORMAS)) {
      detalle.push(`${etiqueta} ${await contar(porQr.where('plataforma', '==', clave))}`)
    }
    console.log(fila(qr, nombre, await contar(porQr), detalle))
  }
  console.log(`  ${'Total'.padEnd(17)} ${String(await contar(base)).padStart(5)}`)
}

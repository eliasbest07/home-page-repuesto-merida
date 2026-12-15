// Prueba las reglas de `visitas_qr` con la API de pruebas de Firebase Rules
// (projects.test): evalúa el texto de las reglas SIN publicarlo.
//
//   node --env-file-if-exists=.env.local scripts/test-visitas-qr-reglas.mjs [reglas-completas.rules]
//   (sin permiso con la cuenta de servicio: RULES_TEST_TOKEN=<token del dueño>)
//
// Sin argumento prueba el bloque de firestore-visitas-qr.rules
// con el mismo isAdmin() de las reglas publicadas. Con argumento, el archivo
// completo que se va a publicar.
//
// La API recibe los datos como JSON y no tiene forma de mandar un Timestamp,
// así que `creado_en == request.time` no puede cumplirse aquí. Los casos
// permitidos usan una copia donde esa comparación acepta la marca
// 'HORA_DEL_SERVIDOR'; los casos denegados corren sobre el texto real.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applicationDefault, cert } from 'firebase-admin/app'

const PROYECTO = process.env.FIREBASE_ADMIN_PROJECT_ID || 'repuestos-merida'
const BLOQUE = readFileSync(new URL('../firestore-visitas-qr.rules', import.meta.url), 'utf8')
const ruta = process.argv[2]
const reglasReales = ruta ? readFileSync(ruta, 'utf8') : `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isAdmin() {
      return request.auth != null
             && request.auth.token.get('admin', false) == true;
    }
${BLOQUE}  }
}
`
assert.ok(reglasReales.includes('match /visitas_qr/{visitaId}'), 'las reglas no traen visitas_qr')
const COMPARACION = 'request.resource.data.creado_en == request.time'
// Solo dentro del bloque de visitas_qr: otras colecciones usan la misma comparación.
const inicioBloque = reglasReales.indexOf('match /visitas_qr/{visitaId}')
const enBloque = reglasReales.indexOf(COMPARACION, inicioBloque)
assert.ok(enBloque > inicioBloque && enBloque - inicioBloque < 1200, 'no encontré creado_en == request.time en visitas_qr')
const reglasConHoraSimulada = reglasReales.slice(0, enBloque)
  + "(request.resource.data.creado_en == request.time || request.resource.data.creado_en == 'HORA_DEL_SERVIDOR')"
  + reglasReales.slice(enBloque + COMPARACION.length)

// La cuenta de servicio de la web no tiene permiso firebaserules.test; se
// puede pasar el token de una cuenta que sí (p. ej. el dueño logueado en el
// CLI de Firebase) en RULES_TEST_TOKEN.
async function tokenDeAcceso() {
  if (process.env.RULES_TEST_TOKEN) return process.env.RULES_TEST_TOKEN
  const credencial = process.env.FIREBASE_SERVICE_ACCOUNT_JSON
    ? cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON))
    : applicationDefault()
  return (await credencial.getAccessToken()).access_token
}
const token = await tokenDeAcceso()

const RUTA = '/databases/(default)/documents/visitas_qr/v1'
const HORA = '2026-12-20T15:00:00Z'
const ANONIMO = null
const USUARIO = { uid: 'cliente1', token: { admin: false } }
const ADMIN = { uid: 'admin1', token: { admin: true } }
const ok = { qr: 1, plataforma: 'android', creado_en: 'HORA_DEL_SERVIDOR' }

const crear = (data, auth = ANONIMO) => ({ request: { auth, method: 'create', path: RUTA, time: HORA, resource: { data } } })
const leer = (method, auth) => ({ request: { auth, method, path: RUTA, time: HORA }, resource: { data: ok } })
const cambiar = (method, auth) => ({ request: { auth, method, path: RUTA, time: HORA, resource: { data: { ...ok, qr: 2 } } }, resource: { data: ok } })

const permitidos = [
  ['anónimo crea #1 android', crear(ok)],
  ['anónimo crea #2 ios', crear({ ...ok, qr: 2, plataforma: 'ios' })],
  ['anónimo crea #3 otro', crear({ ...ok, qr: 3, plataforma: 'otro' })],
  ['usuario con sesión crea', crear(ok, USUARIO)],
  ['admin lee una visita', leer('get', ADMIN)],
  ['admin lista visitas', leer('list', ADMIN)],
]
const denegados = [
  ['qr 4', crear({ ...ok, qr: 4 })],
  ['qr 0', crear({ ...ok, qr: 0 })],
  ['qr como texto "1"', crear({ ...ok, qr: '1' })],
  ['qr decimal 1.5', crear({ ...ok, qr: 1.5 })],
  ['plataforma inventada', crear({ ...ok, plataforma: 'windows' })],
  ['campo extra (teléfono)', crear({ ...ok, telefono: '04141234567' })],
  ['campo extra (ip)', crear({ ...ok, ip: '1.2.3.4' })],
  ['falta plataforma', crear({ qr: 1, creado_en: 'HORA_DEL_SERVIDOR' })],
  ['falta creado_en', crear({ qr: 1, plataforma: 'android' })],
  ['fecha puesta por el cliente', crear({ ...ok, creado_en: '2020-01-01T00:00:00Z' })],
  ['anónimo lee', leer('get', ANONIMO)],
  ['anónimo lista', leer('list', ANONIMO)],
  ['usuario con sesión lee', leer('get', USUARIO)],
  ['usuario con sesión lista', leer('list', USUARIO)],
  ['anónimo edita', cambiar('update', ANONIMO)],
  ['anónimo borra', leer('delete', ANONIMO)],
  ['admin edita desde la página', cambiar('update', ADMIN)],
  ['admin borra desde la página', leer('delete', ADMIN)],
]

async function probar(reglas, casos, expectation) {
  const respuesta = await fetch(`https://firebaserules.googleapis.com/v1/projects/${PROYECTO}:test`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: { files: [{ name: 'firestore.rules', content: reglas }] },
      testSuite: { testCases: casos.map(([, c]) => ({ ...c, expectation })) },
    }),
  })
  const cuerpo = await respuesta.json()
  assert.ok(respuesta.ok, `la API de reglas respondió ${respuesta.status}: ${JSON.stringify(cuerpo).slice(0, 500)}`)
  const problemas = (cuerpo.issues || []).filter((i) => i.severity === 'ERROR')
  assert.equal(problemas.length, 0, `errores de sintaxis: ${JSON.stringify(problemas)}`)
  cuerpo.testResults.forEach((r, i) => {
    assert.equal(r.state, 'SUCCESS', `${expectation} «${casos[i][0]}»: ${JSON.stringify(r).slice(0, 400)}`)
  })
}

await probar(reglasConHoraSimulada, permitidos, 'ALLOW')
await probar(reglasReales, denegados, 'DENY')
// Con el texto real, ni siquiera una visita correcta pasa si creado_en no es la
// hora del servidor: confirma que la comparación sigue ahí.
await probar(reglasReales, [['visita sin hora de servidor', crear(ok)]], 'DENY')

console.log(`Reglas de visitas_qr${ruta ? ` (${ruta})` : ''}: ${permitidos.length} permitidos y ${denegados.length + 1} denegados, como se esperaba.`)

import assert from 'node:assert/strict'

import { direccionSinHash, plataformaDesdeAgente, qrDesdeHash, visitaQr } from '../lib/visitaQr.js'

// Solo #1, #2 y #3 cuentan.
assert.equal(qrDesdeHash('#1'), 1)
assert.equal(qrDesdeHash('#2'), 2)
assert.equal(qrDesdeHash('#3'), 3)
for (const otro of ['', '#', '#0', '#4', '#9', '#12', '#2a', '#descargar', '1', null, undefined]) {
  assert.equal(qrDesdeHash(otro), null, `no debe contar ${otro}`)
}

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; 23108RN04Y) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const IPAD_COMO_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
assert.equal(plataformaDesdeAgente(ANDROID), 'android')
assert.equal(plataformaDesdeAgente(IPHONE), 'ios')
assert.equal(plataformaDesdeAgente(IPAD_COMO_MAC, 5), 'ios')
assert.equal(plataformaDesdeAgente(IPAD_COMO_MAC, 0), 'otro')
assert.equal(plataformaDesdeAgente(WINDOWS), 'otro')
assert.equal(plataformaDesdeAgente(''), 'otro')

// Exactamente tres campos, ninguno personal.
const doc = visitaQr({ qr: 2, plataforma: 'ios', creadoEn: 'HORA_SERVIDOR' })
assert.deepEqual(Object.keys(doc).sort(), ['creado_en', 'plataforma', 'qr'])

assert.equal(direccionSinHash({ pathname: '/', search: '', hash: '#1' }), '/')
assert.equal(direccionSinHash({ pathname: '/', search: '?utm=x', hash: '#3' }), '/?utm=x')

console.log('Contador de QR: 23 comprobaciones superadas.')

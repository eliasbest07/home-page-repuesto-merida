'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { onValue, ref as dbRef } from 'firebase/database'
import { rtdb } from '@/lib/firebase'
import { ensureSession } from '@/lib/rifaSession'
import { MAX_SOURCE_IMAGE_SIZE, MAX_UPLOADED_IMAGE_SIZE, prepareImageForUpload } from '@/lib/imageCompression'
import { CAR_BRANDS, MOTO_BRANDS } from '@/lib/vehicleBrands'
import ControlUsuarios from './ControlUsuarios'

const MapPicker = dynamic(() => import('@/app/components/MapPicker'), { ssr: false })

const DAYS = [
  { key: 'lunes', label: 'Lunes' },
  { key: 'martes', label: 'Martes' },
  { key: 'miercoles', label: 'Miercoles' },
  { key: 'jueves', label: 'Jueves' },
  { key: 'viernes', label: 'Viernes' },
  { key: 'sabado', label: 'Sabado' },
  { key: 'domingo', label: 'Domingo' },
]

const EMPTY_DAY = {
  comercio_id: '',
  nombre_comercio: '',
  whatsapp: '',
  comercio_foto_url: '',
  comercio_direccion: '',
  comercio_lat: null,
  comercio_lng: null,
  tipo_vehiculo: 'carro',
  lista_ventas_repuestos: [],
  marcas_carro: [],
  marcas_moto: [],
}

const EMPTY_REPUESTO = {
  marca: '',
  modelo: '',
  anio: '',
  nombre: '',
  nota: '',
  precio: '',
}

const ALL_REPUESTOS_PAGE_SIZE = 10

function canonPhone(raw) {
  let d = String(raw || '').replace(/\D/g, '')
  if (d.startsWith('58') && d.length >= 12) d = d.slice(2)
  return d.replace(/^0+/, '')
}

function repuestoPhone(item = {}) {
  const candidates = [
    item.comercio_whatsapp,
    item.telefono,
    item.telefono_normalizado,
    item.creado_por,
  ]
  for (const candidate of candidates) {
    const phone = canonPhone(candidate)
    if (phone.length >= 10) return phone
  }
  return ''
}

function commerceKey(commerce = {}) {
  return commerce.comercio_id || canonPhone(commerce.whatsapp || commerce.whatsapp_normalizado)
}

function repuestoBelongsToCommerce(item, commerce = {}, catalogUserIds = []) {
  const itemPhone = repuestoPhone(item)
  const commercePhone = canonPhone(commerce.whatsapp || commerce.whatsapp_normalizado)

  // Las piezas del catálogo pertenecen a la cuenta que las publicó (`userID`),
  // aunque traigan otro WhatsApp o ninguno: así las cuenta la app.
  // La cuenta de la propia ficha también vale: así no depende de que haya
  // llegado `catalog_user_ids` del servidor para contar las piezas con otro WhatsApp.
  if (item.source === 'catalogo' && item.owner_uid && (
    catalogUserIds.includes(item.owner_uid) || item.owner_uid === commerce.realtime_user_uid
  )) return true

  if (isAppPending(item)) {
    if (item.dia && commerce.dia && item.dia !== commerce.dia) return false
    if (item.comercio_id && commerce.comercio_id) return item.comercio_id === commerce.comercio_id

    const itemUid = item.realtime_user_uid || item.app_uid
    if (itemUid && commerce.realtime_user_uid) return itemUid === commerce.realtime_user_uid
  }

  // El WhatsApp es la fuente de enlace para los repuestos creados desde la
  // app. Si ambos lados tienen uno válido, evita que un comercio_id viejo los
  // asigne al comercio incorrecto.
  if (itemPhone && commercePhone) return itemPhone === commercePhone
  if (item.comercio_id && commerce.comercio_id) return item.comercio_id === commerce.comercio_id
  return false
}

function isAppPending(item) {
  return item?.source === 'app_realtime'
}

function isBotPending(item) {
  return item?.source === 'bot_whatsapp'
}

function isAuthorized(value) {
  return value === true || value === 'true' || value === 1 || value === '1'
}

function mergeRepuestos(...collections) {
  const itemsById = new Map()
  for (const collection of collections) {
    for (const item of collection || []) {
      if (item?.id) itemsById.set(item.id, item)
    }
  }
  return Array.from(itemsById.values())
    .sort((a, b) => (b.creado_en ?? 0) - (a.creado_en ?? 0))
}

// Precio en texto libre: antepone "$" solo si es puramente numérico.
function formatPrecio(value) {
  const s = String(value ?? '').trim()
  if (!s) return 'Consultar'
  return /^\d+(\.\d+)?$/.test(s) ? `$${s}` : s
}

function fieldReady(value) {
  if (Array.isArray(value)) return value.length > 0
  return String(value || '').trim().length > 0
}

function normalizeSearchText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es')
}

function formatVisitDuration(seconds) {
  const total = Math.max(0, Number(seconds) || 0)
  if (total < 60) return `${Math.round(total)} s`
  const minutes = Math.floor(total / 60)
  const remainingSeconds = Math.round(total % 60)
  if (minutes < 60) return `${minutes} min ${remainingSeconds} s`
  const hours = Math.floor(minutes / 60)
  return `${hours} h ${minutes % 60} min`
}

function formatAnalyticsDay(day) {
  const date = new Date(`${day}T12:00:00`)
  return Number.isNaN(date.getTime())
    ? day
    : new Intl.DateTimeFormat('es-VE', { day: '2-digit', month: 'short', year: 'numeric' }).format(date)
}

function mergeDayData(value) {
  if (!value || typeof value !== 'object') return { ...EMPTY_DAY, lista_ventas_repuestos: [] }
  return {
    ...EMPTY_DAY,
    ...value,
    tipo_vehiculo: value.tipo_vehiculo === 'moto' ? 'moto' : 'carro',
    lista_ventas_repuestos: Array.isArray(value.lista_ventas_repuestos) ? value.lista_ventas_repuestos : [],
    marcas_carro: Array.isArray(value.marcas_carro) ? value.marcas_carro : [],
    marcas_moto: Array.isArray(value.marcas_moto) ? value.marcas_moto : [],
  }
}

function dayCommerceList(value, day) {
  if (!value || typeof value !== 'object') return []

  if (value.comercios && typeof value.comercios === 'object') {
    return Object.entries(value.comercios)
      .filter(([, commerce]) => commerce && typeof commerce === 'object')
      .map(([id, commerce]) => mergeDayData({ ...commerce, comercio_id: commerce.comercio_id || id, dia: day }))
  }

  if (Array.isArray(value)) {
    return value
      .filter((commerce) => commerce && typeof commerce === 'object')
      .map((commerce, index) => mergeDayData({ ...commerce, comercio_id: commerce.comercio_id || `legacy_${index}`, dia: day }))
  }

  if (value.nombre_comercio || value.whatsapp || value.comercio_foto_url || value.comercio_direccion) {
    return [mergeDayData({ ...value, comercio_id: value.comercio_id || 'principal', dia: day })]
  }

  return []
}

function StatusPill({ children, tone = 'neutral' }) {
  const tones = {
    neutral: 'bg-gray-100 text-gray-700',
    good: 'bg-emerald-100 text-emerald-800',
    warn: 'bg-amber-100 text-amber-800',
  }
  return (
    <span className={`inline-flex h-7 items-center rounded-full px-3 text-xs font-extrabold ${tones[tone]}`}>
      {children}
    </span>
  )
}

function PrimaryButton({ children, className = '', ...props }) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-11 items-center justify-center rounded-lg bg-[#20263a] px-4 text-sm font-extrabold text-white shadow-sm transition hover:bg-[#111827] disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}

function SoftButton({ children, active = false, className = '', ...props }) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-11 items-center justify-center rounded-lg border px-4 text-sm font-extrabold transition ${active
          ? 'border-[#20263a] bg-[#20263a] text-white'
          : 'border-gray-200 bg-white text-gray-800 hover:border-amber-300 hover:bg-amber-50'
        } ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}

function DangerButton({ children, className = '', ...props }) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-11 items-center justify-center rounded-lg border border-red-200 bg-red-50 px-4 text-sm font-extrabold text-red-700 transition hover:border-red-300 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}

// Fotos del repuesto: lista con scroll horizontal (2 a la vista) + agregar (máx 4).
function RepuestoFotos({ fotos = [], uploading = false, removingUrl = '', onPick, onRemove }) {
  return (
    <div className="mt-3 border-t border-slate-100 pt-3">
      <div className="flex gap-2 overflow-x-auto">
        {fotos.map((url) => (
          <div
            key={url}
            className="relative aspect-[4/3] w-[calc(50%-4px)] shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white"
          >
            <a href={url} target="_blank" rel="noreferrer" className="absolute inset-0">
              <Image src={url} alt="Foto del repuesto" fill unoptimized className="object-contain p-1" />
            </a>
            {onRemove && (
              <button
                type="button"
                onClick={() => onRemove(url)}
                disabled={removingUrl === url}
                className="absolute right-1 top-1 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-red-600 text-base font-extrabold text-white shadow disabled:opacity-50"
                aria-label="Descartar foto"
                title="Descartar foto"
              >
                ×
              </button>
            )}
          </div>
        ))}
        {onPick && fotos.length < 4 && (
          <label
            className={`flex aspect-[4/3] w-[calc(50%-4px)] shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-2 text-center text-xs font-bold text-slate-500 hover:border-amber-400 ${uploading ? 'pointer-events-none opacity-60' : ''}`}
          >
            {uploading ? (
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-amber-400/30 border-t-amber-400" />
            ) : (
              <>
                <span className="text-lg leading-none">+</span>
                <span>Agregar foto</span>
              </>
            )}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              disabled={uploading}
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                onPick(file)
              }}
            />
          </label>
        )}
      </div>
      <p className="mt-1 text-[11px] text-slate-400">{fotos.length}/4 fotos</p>
    </div>
  )
}

function RepuestoFotosNuevo({ photos = [], onPick, onRemove }) {
  return (
    <div className="border-t border-slate-100 pt-3">
      <p className="mb-2 text-xs font-extrabold uppercase tracking-wide text-slate-500">
        Fotos del repuesto a publicar
      </p>
      <div className="flex gap-2 overflow-x-auto">
        {photos.map((photo, index) => (
          <div
            key={photo.url}
            className="relative aspect-[4/3] w-[calc(50%-4px)] shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white"
          >
            <Image src={photo.url} alt="Foto del repuesto" fill unoptimized className="object-contain p-1" />
            <button
              type="button"
              onClick={() => onRemove(index)}
              className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-red-600 text-sm font-extrabold leading-none text-white shadow"
              aria-label="Quitar foto"
            >
              ×
            </button>
          </div>
        ))}
        {photos.length < 4 && (
          <label className="flex aspect-[4/3] w-[calc(50%-4px)] shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 bg-white px-2 text-center text-xs font-bold text-slate-500 hover:border-amber-400">
            <span className="text-lg leading-none">+</span>
            <span>Agregar foto</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                onPick(file)
              }}
            />
          </label>
        )}
      </div>
      <p className="mt-1 text-[11px] text-slate-400">{photos.length}/4 fotos</p>
    </div>
  )
}

function MiniLocationMap({ lat, lng }) {
  if (lat == null || lng == null) return null

  const latNumber = Number(lat)
  const lngNumber = Number(lng)
  if (!Number.isFinite(latNumber) || !Number.isFinite(lngNumber)) return null

  const query = `${latNumber},${lngNumber}`
  const embedSrc = `https://maps.google.com/maps?q=${encodeURIComponent(query)}&z=17&output=embed`
  const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`

  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className="relative aspect-[16/9] w-full bg-slate-100">
        <iframe
          title="Ubicacion del comercio"
          src={embedSrc}
          className="absolute inset-0 h-full w-full"
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
        />
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-3 py-2">
        <span className="text-xs font-bold text-slate-600">Punto guardado</span>
        <a
          href={mapUrl}
          target="_blank"
          rel="noreferrer"
          className="text-xs font-extrabold text-amber-700 hover:text-amber-800"
        >
          Abrir mapa
        </a>
      </div>
    </div>
  )
}

// Icono minimo para el dock de accesos rapidos movil.
function QuickIcon({ name }) {
  const paths = {
    tienda: 'M4 9h16l-1 10a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1L4 9Zm2-5h12l1.5 5h-15L6 4Z',
    ficha: 'M6 3h9l4 4v14H6V3Zm8 0v5h5M9 12h7M9 16h7',
    aprobar: 'M20 7 10 17l-5-5',
    catalogo: 'M4 5h7v14H4V5Zm9 0h7v14h-7V5Z',
    lista: 'M4 6h16M4 12h16M4 18h16',
    mas: 'M12 5v14M5 12h14',
    grafico: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
    arriba: 'M12 19V5M5 12l7-7 7 7',
    menu: 'M4 6h16M4 12h16M4 18h16',
    cerrar: 'M6 6l12 12M18 6 6 18',
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
      <path d={paths[name] || paths.lista} />
    </svg>
  )
}

function QuickAction({ icon, label, badge = null, tone = 'neutral', onClick }) {
  const tones = {
    neutral: 'bg-white/10 text-white',
    warn: 'bg-amber-400 text-[#20263a]',
    good: 'bg-emerald-400 text-[#0b2e22]',
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-extrabold text-white transition active:scale-[0.98] hover:bg-white/10"
    >
      <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${tones[tone]}`}>
        <QuickIcon name={icon} />
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge !== null && (
        <span className={`inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full px-2 text-[11px] font-extrabold ${badge > 0 ? 'bg-amber-400 text-[#20263a]' : 'bg-white/15 text-white/70'}`}>
          {badge}
        </span>
      )}
    </button>
  )
}

export default function ComercioAutorizacionPage() {
  const router = useRouter()
  const repuestoFormRef = useRef(null)
  const pendingRepuestosRef = useRef(null)
  const publishedRepuestosRef = useRef(null)
  const commerceInfoRef = useRef(null)
  const sidebarRef = useRef(null)
  const pendingSectionRef = useRef(null)
  const allRepuestosSectionRef = useRef(null)
  const salesInventoryRef = useRef(null)
  const [quickMenuOpen, setQuickMenuOpen] = useState(false)
  // El pill "Cookies" de CookieConsent vive en la misma esquina; si esta visible subimos el dock.
  const [cookiePillVisible, setCookiePillVisible] = useState(false)
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)
  const [realtimeProfile, setRealtimeProfile] = useState(null)
  const [globalComerciosPorDia, setGlobalComerciosPorDia] = useState({})
  const [selectedDay, setSelectedDay] = useState('lunes')
  const [selectedCommerceId, setSelectedCommerceId] = useState('')
  const [commerceSearch, setCommerceSearch] = useState('')
  const [showNamedList, setShowNamedList] = useState(true)
  const [registeredCommerces, setRegisteredCommerces] = useState([])
  const [showRegisteredList, setShowRegisteredList] = useState(true)
  const [showBadWhatsappList, setShowBadWhatsappList] = useState(true)
  const [showNamelessList, setShowNamelessList] = useState(true)
  const [showSidebarLists, setShowSidebarLists] = useState(true)
  const [showAllRepuestos, setShowAllRepuestos] = useState(false)
  const [showHomeAnalytics, setShowHomeAnalytics] = useState(false)
  const [showUserControl, setShowUserControl] = useState(false)
  const [showSalesInventory, setShowSalesInventory] = useState(true)
  const [allRepuestosFilter, setAllRepuestosFilter] = useState('todos')
  const [allRepuestosPage, setAllRepuestosPage] = useState(1)
  const [activePanel, setActivePanel] = useState('comercios')
  const [selectedVenta, setSelectedVenta] = useState('')
  const [form, setForm] = useState(EMPTY_DAY)
  const [photoFile, setPhotoFile] = useState(null)
  const [photoPreview, setPhotoPreview] = useState('')
  const [mapOpen, setMapOpen] = useState(false)
  const [draftItem, setDraftItem] = useState('')
  const [saving, setSaving] = useState(false)
  const [preparingPhoto, setPreparingPhoto] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [repuestos, setRepuestos] = useState([])
  const [catalogUserIdsByCommerce, setCatalogUserIdsByCommerce] = useState({})
  const [repuestosLoading, setRepuestosLoading] = useState(false)
  const [allRepuestosLoaded, setAllRepuestosLoaded] = useState(false)
  const [repuestoSaving, setRepuestoSaving] = useState(false)
  const [repuestoForm, setRepuestoForm] = useState(EMPTY_REPUESTO)
  const [uploadingPhotoId, setUploadingPhotoId] = useState('')
  const [removingPhotoUrl, setRemovingPhotoUrl] = useState('')
  const [editingRepuestoId, setEditingRepuestoId] = useState('')
  const [editingRepuestoForm, setEditingRepuestoForm] = useState(EMPTY_REPUESTO)
  const [editingRepuestoSaving, setEditingRepuestoSaving] = useState(false)
  const [archivingRepuestoId, setArchivingRepuestoId] = useState('')
  const [restoringRepuestoId, setRestoringRepuestoId] = useState('')
  const [visibilityRepuestoId, setVisibilityRepuestoId] = useState('')
  const [pendingRepuestoPhotos, setPendingRepuestoPhotos] = useState([])
  const [homeAnalytics, setHomeAnalytics] = useState([])
  const [homeAnalyticsLoading, setHomeAnalyticsLoading] = useState(false)
  const pendingCommerceSelectionRef = useRef(null)
  const lastSelectedDayRef = useRef(selectedDay)

  useEffect(() => {
    const read = () => {
      try {
        setCookiePillVisible(window.localStorage.getItem('repuestos-merida-cookie-consent') === 'rejected')
      } catch { setCookiePillVisible(false) }
    }
    read()
    window.addEventListener('repuestos-merida:cookie-consent', read)
    return () => window.removeEventListener('repuestos-merida:cookie-consent', read)
  }, [])

  useEffect(() => {
    let cancelled = false
    ensureSession().then((current) => {
      if (cancelled) return
      if (!current?.telefono) {
        router.replace(`/login?redirect=${encodeURIComponent('/usuario/comercio/autorizacion')}`)
        return
      }
      setSession(current)
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [router])

  useEffect(() => {
    const uid = session?.canonical_uid
      || session?.realtime_uid
      || session?.perfil?.uid
      || session?.prefill?.uid
    if (!uid) return undefined
    const offs = []
    const mergeProfile = (value) => {
      if (!value || typeof value !== 'object') return
      setRealtimeProfile((current) => ({ ...(current || {}), ...value }))
    }
    const watch = (path) => {
      const off = onValue(dbRef(rtdb, path), (snap) => mergeProfile(snap.val()))
      offs.push(off)
    }

    watch(`users/${uid}`)

    return () => offs.forEach((off) => { try { off() } catch { } })
  }, [session])

  const profile = useMemo(
    () => ({ ...(session?.perfil || session?.prefill || {}), ...(realtimeProfile || {}) }),
    [session?.perfil, session?.prefill, realtimeProfile],
  )
  const authorized = isAuthorized(profile.autorizado)

  const selectedSavedDay = globalComerciosPorDia?.[selectedDay] || profile.comercios_por_dia?.[selectedDay] || null
  const dayCommerces = useMemo(
    () => dayCommerceList(selectedSavedDay, selectedDay),
    [selectedSavedDay, selectedDay],
  )
  const allGlobalCommerces = useMemo(() => (
    Object.entries(globalComerciosPorDia || {}).flatMap(([day, value]) => dayCommerceList(value, day))
  ), [globalComerciosPorDia])
  const visibleCommerces = useMemo(() => {
    const byId = new Map(dayCommerces.map((commerce) => [commerce.comercio_id, commerce]))
    const knownPhones = new Set(dayCommerces.map((commerce) => canonPhone(commerce.whatsapp)).filter(Boolean))

    for (const item of repuestos) {
      if (item.aprobado || item.archivado) continue
      if (item.dia && item.dia !== selectedDay) continue
      const phone = repuestoPhone(item)
      if (!phone || knownPhones.has(phone)) continue
      const id = `phone_${phone}`
      if (!byId.has(id)) {
        byId.set(id, mergeDayData({
          comercio_id: id,
          dia: selectedDay,
          nombre_comercio: item.app_association_status === 'sin_comercio'
            ? `${item.comercio_nombre || 'Usuario de la app'} · sin comercio vinculado`
            : item.comercio_nombre || 'Comercio pendiente',
          whatsapp: item.comercio_whatsapp || item.telefono || item.creado_por,
          realtime_user_uid: item.realtime_user_uid || item.app_uid || '',
          lista_ventas_repuestos: item.venta ? [item.venta] : ['Repuestos destacados'],
          tipo_vehiculo: item.tipo_vehiculo || 'carro',
        }))
      }
    }

    return Array.from(byId.values())
  }, [dayCommerces, repuestos, selectedDay])
  const isNamelessCommerce = (commerce) =>
    !fieldReady(commerce.nombre_comercio) || /sin\s*nombre/i.test(commerce.nombre_comercio)
  const hasValidWhatsapp = (commerce) => canonPhone(commerce.whatsapp).length >= 10
  const namedCommerces = visibleCommerces.filter((c) => !isNamelessCommerce(c) && hasValidWhatsapp(c))
  const badWhatsappCommerces = visibleCommerces.filter((c) => !isNamelessCommerce(c) && !hasValidWhatsapp(c))
  const namelessCommerces = visibleCommerces.filter((c) => isNamelessCommerce(c))
  const commerceSearchTerm = normalizeSearchText(commerceSearch.trim())
  const searchedCommerces = commerceSearchTerm
    ? allGlobalCommerces.filter((commerce) => (
      normalizeSearchText(commerce.nombre_comercio).includes(commerceSearchTerm)
    ))
    : []
  const brands = form.tipo_vehiculo === 'moto' ? MOTO_BRANDS : CAR_BRANDS
  const selectedBrands = form.tipo_vehiculo === 'moto' ? form.marcas_moto : form.marcas_carro
  const allSelectedBrands = [
    ...form.marcas_carro.map((name) => ({ name, type: 'Carro' })),
    ...form.marcas_moto.map((name) => ({ name, type: 'Moto' })),
  ]
  const dayLabel = DAYS.find((day) => day.key === selectedDay)?.label || 'Lunes'
  const photoSrc = photoPreview || form.comercio_foto_url
  const locationReady = form.comercio_lat != null && form.comercio_lng != null
  const commerceIdentity = form.identity_verification || {}
  const commerceCedulaVerified = commerceIdentity.verified === true
  const commerceCedulaPending = commerceIdentity.status === 'pendiente'
  const commerceEligibility = form.publication_eligibility || {}
  const commerceCanPublish = commerceEligibility.allowed === true
  const savedVenta = selectedVenta || form.lista_ventas_repuestos[0] || ''
  // Muchos comercios (p. ej. los que llegan por el bot) no tienen ventas en su
  // ficha. Sin una venta el botón de crear quedaba deshabilitado sin explicación.
  const currentVenta = savedVenta || 'Repuestos'
  const catalogUserIdsFor = (commerce = {}) => Array.from(new Set([
    ...(catalogUserIdsByCommerce[commerceKey(commerce)] || []),
    commerce.catalog_user_id,
    commerce.publication_eligibility?.catalogUserId,
  ].filter(Boolean)))
  const belongsToCommerce = (item, commerce) => (
    repuestoBelongsToCommerce(item, commerce, catalogUserIdsFor(commerce))
  )
  const commerceRepuestos = repuestos.filter((item) => {
    if (belongsToCommerce(item, form)) return true
    if (repuestoPhone(item) || item.comercio_id) return false
    if (item.dia) return item.dia === selectedDay
    return false
  })
  const pendingApprovalCount = commerceRepuestos.filter((item) => !item.aprobado && !item.archivado).length
  const repuestosForCommerce = (commerce) => {
    return repuestos.filter((item) => {
      if (belongsToCommerce(item, commerce)) return true
      if (repuestoPhone(item) || item.comercio_id) return false
      return selectedCommerceId === commerce.comercio_id && (!item.dia || item.dia === selectedDay)
    })
  }
  const pendingCountForCommerce = (commerce) => repuestos.filter((item) => {
    if (item.aprobado || item.archivado) return false
    if (belongsToCommerce(item, commerce)) return true
    if (repuestoPhone(item) || item.comercio_id) return false
    return selectedCommerceId === commerce.comercio_id && (!item.dia || item.dia === selectedDay)
  }).length
  const repuestosVisibles = commerceRepuestos.filter((item) => {
    if (item.archivado) return false
    if (savedVenta && item.venta && item.venta !== savedVenta) return false
    return true
  })
  // Bandeja global: los pendientes de TODOS los días. La lista lateral solo
  // muestra los comercios del día seleccionado, así que un pendiente de un
  // comercio guardado en otro día quedaba sin forma de encontrarse.
  const pendingInbox = (() => {
    const groups = new Map()
    let orphanCount = 0
    for (const item of repuestos) {
      if (item.aprobado || item.archivado || item.eliminado) continue
      const matches = allGlobalCommerces.filter((commerce) => belongsToCommerce(item, commerce))
      const commerce = matches.find((candidate) => candidate.dia === item.dia) || matches[0]
      if (!commerce) {
        orphanCount += 1
        continue
      }
      const key = `${commerce.dia}_${commerce.comercio_id}`
      const group = groups.get(key) || { commerce, count: 0 }
      group.count += 1
      groups.set(key, group)
    }
    return {
      groups: Array.from(groups.values()).sort((a, b) => b.count - a.count),
      orphanCount,
    }
  })()
  const repuestosPendientes = commerceRepuestos.filter((item) => !item.aprobado && !item.archivado)
  const repuestosPublicados = commerceRepuestos.filter((item) => item.aprobado && !item.archivado)
  const repuestosArchivados = commerceRepuestos.filter((item) => item.archivado)
  const commerceNameByPhone = useMemo(() => {
    const map = {}
    for (const commerce of allGlobalCommerces) {
      const phone = canonPhone(commerce.whatsapp)
      if (phone && !map[phone] && fieldReady(commerce.nombre_comercio)) map[phone] = commerce.nombre_comercio
    }
    return map
  }, [allGlobalCommerces])
  const commerceNameForItem = (item) =>
    commerceNameByPhone[repuestoPhone(item)] || item.comercio_nombre || 'Comercio sin nombre'
  const allRepuestosSorted = [...repuestos].sort((a, b) => (b.creado_en ?? 0) - (a.creado_en ?? 0))
  const allRepuestosFiltered = allRepuestosSorted.filter((item) => {
    if (allRepuestosFilter === 'pendiente') return !item.aprobado && !item.archivado
    if (allRepuestosFilter === 'aprobado') return item.aprobado
    if (allRepuestosFilter === 'archivado') return item.archivado
    return true
  })
  const allRepuestosTotalPages = Math.max(1, Math.ceil(allRepuestosFiltered.length / ALL_REPUESTOS_PAGE_SIZE))
  const allRepuestosCurrentPage = Math.min(allRepuestosPage, allRepuestosTotalPages)
  const allRepuestosPageStart = (allRepuestosCurrentPage - 1) * ALL_REPUESTOS_PAGE_SIZE
  const allRepuestosPageItems = allRepuestosFiltered.slice(
    allRepuestosPageStart,
    allRepuestosPageStart + ALL_REPUESTOS_PAGE_SIZE,
  )
  // La lista de marcas del repuesto sigue al toggle Carro/Moto (form.tipo_vehiculo):
  // muestra las marcas que atiende el comercio para ese tipo y, si no eligio ninguna,
  // cae al catalogo completo del tipo seleccionado.
  const marcaSource = selectedBrands.length > 0
    ? selectedBrands
    : brands.map((brand) => brand.name)
  const marcaOptions = [...new Set(marcaSource)].map((name) => ({
    name,
    icon: brands.find((brand) => brand.name === name)?.icon || '',
  }))
  const repuestoFormReady = Boolean(
    session?.token
    && selectedCommerceId
    && commerceCanPublish
    && currentVenta
    && repuestoForm.marca
    && repuestoForm.modelo.trim()
    && repuestoForm.nombre.trim(),
  )
  const repuestoFormMissing = [
    !selectedCommerceId && 'guardar o seleccionar el comercio',
    selectedCommerceId && !commerceCanPublish && 'que el comercio esté habilitado para publicar (cédula, cuenta y autorización)',
    !repuestoForm.marca && 'elegir la marca',
    !repuestoForm.modelo.trim() && 'escribir el modelo',
    !repuestoForm.nombre.trim() && 'escribir el nombre del repuesto',
  ].filter(Boolean)

  // Si al cambiar el toggle Carro/Moto la marca elegida ya no esta en la lista, se limpia.
  useEffect(() => {
    setRepuestoForm((current) => {
      if (!current.marca) return current
      if (marcaOptions.some((brand) => brand.name === current.marca)) return current
      return { ...current, marca: '' }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.tipo_vehiculo])

  useEffect(() => {
    const dayChanged = lastSelectedDayRef.current !== selectedDay
    lastSelectedDayRef.current = selectedDay
    const commerceList = dayCommerceList(selectedSavedDay, selectedDay)
    const requestedCommerce = pendingCommerceSelectionRef.current
    const requestedForSelectedDay = requestedCommerce?.dia === selectedDay
    // Si la lista del dia se refresca (p. ej. tras guardar) y el comercio
    // seleccionado sigue existiendo, se mantiene la seleccion y el formulario.
    const persistedCommerce = commerceList.find((commerce) => commerce.comercio_id === selectedCommerceId)
    if (!dayChanged && !requestedForSelectedDay && selectedCommerceId && persistedCommerce) {
      // Conserva los campos que el administrador esté editando, pero incorpora
      // los metadatos privados que llegan después desde la API. Sin esta mezcla,
      // una selección hecha antes de terminar la carga quedaba para siempre como
      // "Cédula no verificada" aunque el perfil canónico estuviera aprobado.
      setForm((current) => ({
        ...current,
        identity_verification: persistedCommerce.identity_verification || current.identity_verification,
        publication_eligibility: persistedCommerce.publication_eligibility || current.publication_eligibility,
        realtime_user_uid: persistedCommerce.realtime_user_uid || current.realtime_user_uid,
      }))
      return
    }
    const next = requestedForSelectedDay ? requestedCommerce : (commerceList[0] || { ...EMPTY_DAY })
    if (requestedForSelectedDay) pendingCommerceSelectionRef.current = null
    setForm(next)
    setSelectedCommerceId(next.comercio_id || '')
    setSelectedVenta(next.lista_ventas_repuestos[0] || '')
    setPhotoFile(null)
    setPhotoPreview('')
    setError('')
    setMessage('')
    setActivePanel('comercios')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDay, selectedSavedDay])

  useEffect(() => {
    if (!photoFile) {
      setPhotoPreview('')
      return undefined
    }
    const url = URL.createObjectURL(photoFile)
    setPhotoPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [photoFile])

  useEffect(() => {
    if (!session?.token) return
    loadRepuestos()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.token, selectedCommerceId, form.whatsapp])

  useEffect(() => {
    if (!session?.token || !authorized) return
    let cancelled = false
    fetch('/api/usuario/comercio/autorizacion', {
      headers: { Authorization: `Bearer ${session.token}` },
      cache: 'no-store',
    })
      .then((res) => res.json())
      .then((body) => {
        if (cancelled) return
        if (!body.ok) return
        setGlobalComerciosPorDia(body.comercios_por_dia || {})
        setRegisteredCommerces(Array.isArray(body.comercios_registrados) ? body.comercios_registrados : [])
      })
      .catch(() => {
        if (!cancelled) {
          setGlobalComerciosPorDia({})
          setRegisteredCommerces([])
        }
      })
    return () => { cancelled = true }
  }, [session?.token, authorized])

  function setField(name, value) {
    setForm((current) => ({ ...current, [name]: value }))
  }

  function setCommerceWhatsapp(value) {
    setForm((current) => {
      const samePhone = canonPhone(current.whatsapp) === canonPhone(value)
      return {
        ...current,
        whatsapp: value,
        ...(samePhone ? {} : {
          identity_verification: undefined,
          publication_eligibility: undefined,
          realtime_user_uid: '',
        }),
      }
    })
  }

  async function loadHomeAnalytics() {
    if (!session?.token) return
    setHomeAnalyticsLoading(true)
    try {
      const res = await fetch('/api/analytics/pagina-principal', {
        headers: { Authorization: `Bearer ${session.token}` },
        cache: 'no-store',
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) throw new Error(body.error || 'No se pudieron cargar las estadísticas.')
      setHomeAnalytics(body.days || [])
    } catch (err) {
      setError(err.message || 'No se pudieron cargar las estadísticas.')
    } finally {
      setHomeAnalyticsLoading(false)
    }
  }

  function toggleHomeAnalytics() {
    if (showHomeAnalytics) {
      setShowHomeAnalytics(false)
      return
    }
    setShowHomeAnalytics(true)
    if (homeAnalytics.length === 0 && !homeAnalyticsLoading) loadHomeAnalytics()
  }

  function toggleBrand(name, vehicleType = form.tipo_vehiculo) {
    const key = vehicleType === 'moto' ? 'marcas_moto' : 'marcas_carro'
    setForm((current) => {
      const currentList = current[key] || []
      const nextList = currentList.includes(name)
        ? currentList.filter((item) => item !== name)
        : [...currentList, name]
      return { ...current, [key]: nextList }
    })
  }

  function selectCommerce(commerce) {
    const next = mergeDayData(commerce)
    setSelectedCommerceId(next.comercio_id || '')
    setForm(next)
    setSelectedVenta(next.lista_ventas_repuestos[0] || '')
    setPhotoFile(null)
    setPhotoPreview('')
    setError('')
    setMessage('')
    setActivePanel('comercio')
  }

  function selectSearchedCommerce(commerce) {
    if (commerce.dia && commerce.dia !== selectedDay) {
      pendingCommerceSelectionRef.current = commerce
      setSelectedDay(commerce.dia)
      return
    }
    selectCommerce(commerce)
  }

  // Lista real: comercios con al menos un repuesto publicado en `merida`.
  function selectRegisteredCommerce(item) {
    const ficha = item.ficha
      ? allGlobalCommerces.find((commerce) => (
        commerce.comercio_id === item.ficha.comercio_id && commerce.dia === item.ficha.dia
      ))
      : null
    if (ficha) {
      selectSearchedCommerce(ficha)
      return
    }
    // Publica en el catálogo pero no tiene ficha en el panel: se precarga con
    // lo que dicen sus piezas para guardarla en el día que corresponda.
    setSelectedCommerceId('')
    setForm({
      ...EMPTY_DAY,
      nombre_comercio: item.nombre_comercio || '',
      whatsapp: item.whatsapp || '',
      comercio_direccion: item.comercio_direccion || '',
      comercio_lat: item.comercio_lat ?? null,
      comercio_lng: item.comercio_lng ?? null,
      tipo_vehiculo: item.tipo_vehiculo === 'moto' ? 'moto' : 'carro',
      identity_verification: item.identity_verification,
      catalog_user_id: item.user_id || '',
    })
    setSelectedVenta('')
    setPhotoFile(null)
    setPhotoPreview('')
    setError('')
    setMessage(`${item.nombre_comercio} publica en el catálogo pero no tiene ficha en el panel. Completa la foto y guárdala en este día para crear pendientes.`)
    setActivePanel('comercio')
    window.setTimeout(() => {
      commerceInfoRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 50)
  }

  function renderRegisteredButton(item) {
    const verified = item.identity_verification?.verified === true
    const active = Boolean(item.ficha) && selectedCommerceId === item.ficha.comercio_id && selectedDay === item.ficha.dia
    const fichaDay = item.ficha ? DAYS.find((day) => day.key === item.ficha.dia)?.label || item.ficha.dia : ''
    return (
      <button
        key={item.user_id}
        type="button"
        onClick={() => selectRegisteredCommerce(item)}
        className={`min-w-0 w-full overflow-hidden rounded-lg border px-3 py-2 text-left transition ${
          active ? 'border-[#20263a] bg-slate-50 ring-2 ring-amber-200' : 'border-slate-200 bg-white hover:border-amber-300'
        }`}
      >
        <span className="block whitespace-normal break-words text-sm font-extrabold text-slate-950">
          {item.nombre_comercio}
        </span>
        <span className="mt-1 block whitespace-normal break-words text-xs font-semibold text-slate-500">
          {item.whatsapp || 'Sin WhatsApp'} · {item.piezas} {item.piezas === 1 ? 'repuesto' : 'repuestos'}
          {fichaDay ? ` · ${fichaDay}` : ' · sin ficha'}
        </span>
        {/* Publicar en `merida` lo hace válido; la cédula faltante es solo una nota de datos. */}
        <span className="mt-1.5 flex flex-wrap gap-1">
          <span className="inline-flex rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700">
            Válido
          </span>
          {!verified && (
            <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-extrabold text-slate-600">
              Nota: cédula sin registrar
            </span>
          )}
          {!item.ficha && (
            <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-extrabold text-slate-600">
              Nota: sin ficha en el panel
            </span>
          )}
        </span>
      </button>
    )
  }

  function renderCommerceButton(commerce, showDay = false) {
    const active = selectedCommerceId === commerce.comercio_id && (!showDay || commerce.dia === selectedDay)
    const pendingCount = pendingCountForCommerce(commerce)
    const commerceDayLabel = DAYS.find((day) => day.key === commerce.dia)?.label || commerce.dia
    return (
      <button
        key={showDay ? `${commerce.dia}_${commerce.comercio_id}` : commerce.comercio_id}
        type="button"
        onClick={() => (showDay ? selectSearchedCommerce(commerce) : selectCommerce(commerce))}
        className={`min-w-0 w-full overflow-hidden rounded-lg border px-3 py-2 text-left transition ${
          active ? 'border-[#20263a] bg-slate-50 ring-2 ring-amber-200' : 'border-slate-200 bg-white hover:border-amber-300'
        }`}
      >
        <span className="block whitespace-normal break-words text-sm font-extrabold text-slate-950">
          {commerce.nombre_comercio || 'Comercio sin nombre'}
        </span>
        <span className="mt-1 flex min-w-0 items-start justify-between gap-2">
          <span className="min-w-0 whitespace-normal break-words text-xs font-semibold text-slate-500">
            {showDay && commerceDayLabel ? `${commerceDayLabel} · ` : ''}{commerce.whatsapp || 'Sin WhatsApp'}
          </span>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
            pendingCount > 0 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-700'
          }`}>
            {pendingCount}
          </span>
        </span>
      </button>
    )
  }

  function resetCurrentDay() {
    setForm({ ...EMPTY_DAY, tipo_vehiculo: form.tipo_vehiculo })
    setSelectedCommerceId('')
    setSelectedVenta('')
    setPhotoFile(null)
    setPhotoPreview('')
    setDraftItem('')
    setMessage('Formulario limpio para crear un comercio nuevo en este dia.')
    setError('')
    setActivePanel('comercio')
    window.setTimeout(() => {
      commerceInfoRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 50)
  }

  function openPendingRepuestoForm() {
    if (!selectedCommerceId) {
      setError('Guarda este comercio antes de agregar repuestos.')
      setActivePanel('comercio')
      return
    }
    if (!commerceCanPublish) {
      setError('Este comercio necesita estar registrado, tener una cuenta vinculada y una cédula aprobada antes de crear repuestos.')
      setActivePanel('comercio')
      return
    }

    let venta = currentVenta
    if (!venta) {
      venta = 'Repuestos destacados'
      setForm((current) => ({
        ...current,
        lista_ventas_repuestos: Array.from(new Set([...current.lista_ventas_repuestos, venta])),
      }))
      setSelectedVenta(venta)
    }

    setRepuestoForm((current) => ({
      ...EMPTY_REPUESTO,
      marca: current.marca || selectedBrands[0] || '',
    }))
    clearPendingRepuestoPhotos()
    setError('')
    setMessage('Completa los datos para crear un repuesto pendiente.')
    setShowSalesInventory(true)
    setActivePanel('repuestos')
    window.setTimeout(() => {
      repuestoFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 50)
  }

  async function loadCommerceForWhatsapp(rawPhone = form.whatsapp) {
    const target = canonPhone(rawPhone)
    if (target.length < 10) return false
    const existing = visibleCommerces.find((commerce) => canonPhone(commerce.whatsapp) === target)
      || allGlobalCommerces.find((commerce) => canonPhone(commerce.whatsapp) === target)
    if (existing && existing.comercio_id !== selectedCommerceId) {
      selectCommerce({ ...existing, dia: selectedDay })
      setMessage('Comercio cargado por WhatsApp para editar su informacion publica.')
      return true
    }
    if (existing?.identity_verification) {
      setForm((current) => ({
        ...current,
        identity_verification: existing.identity_verification,
        publication_eligibility: existing.publication_eligibility || current.publication_eligibility,
        realtime_user_uid: existing.realtime_user_uid || current.realtime_user_uid,
      }))
      return true
    }

    if (!session?.token) return false
    try {
      const params = new URLSearchParams({ telefono: rawPhone })
      const res = await fetch(`/api/usuario/comercio/autorizacion?${params}`, {
        headers: { Authorization: `Bearer ${session.token}` },
        cache: 'no-store',
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) throw new Error(body.error || 'No se pudo consultar la cédula.')
      setForm((current) => {
        if (canonPhone(current.whatsapp) !== target) return current
        return {
          ...current,
          identity_verification: body.identity_verification || {},
          publication_eligibility: undefined,
          realtime_user_uid: body.realtime_user_uid || '',
        }
      })
      setMessage(body.identity_verification?.verified
        ? 'Cédula verificada para este WhatsApp.'
        : 'Este WhatsApp todavía no tiene una cédula verificada.')
      return true
    } catch (err) {
      setError(err.message || 'No se pudo consultar la cédula del comercio.')
      return false
    }
  }

  async function selectPhoto(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    setError('')
    setMessage('')
    if (!file) return
    if (!file.type.startsWith('image/') || file.size > MAX_SOURCE_IMAGE_SIZE) {
      setError('Selecciona una imagen valida de hasta 20 MB.')
      return
    }
    setPreparingPhoto(true)
    try {
      const prepared = await prepareImageForUpload(file)
      if (prepared.size > MAX_UPLOADED_IMAGE_SIZE) throw new Error('La foto no pudo reducirse lo suficiente.')
      setPhotoFile(prepared)
    } catch (err) {
      setError(err?.message || 'No se pudo preparar la imagen.')
    } finally {
      setPreparingPhoto(false)
    }
  }

  function addListItem() {
    const value = draftItem.trim()
    if (!value) return
    setForm((current) => ({
      ...current,
      lista_ventas_repuestos: Array.from(new Set([...current.lista_ventas_repuestos, value])).slice(0, 80),
    }))
    setSelectedVenta(value)
    setDraftItem('')
  }

  function removeListItem(index) {
    setForm((current) => {
      const next = current.lista_ventas_repuestos.filter((_, itemIndex) => itemIndex !== index)
      if (!next.includes(selectedVenta)) setSelectedVenta(next[0] || '')
      return { ...current, lista_ventas_repuestos: next }
    })
  }

  async function loadRepuestos() {
    setRepuestosLoading(true)
    try {
      const approvalParams = new URLSearchParams({ scope: 'approval' })
      const commerceParams = new URLSearchParams({ scope: 'commerce' })
      const commerceId = selectedCommerceId || form.comercio_id
      const commercePhone = form.whatsapp || form.whatsapp_normalizado
      const realtimeUid = form.realtime_user_uid
      const catalogUserId = form.catalog_user_id || form.publication_eligibility?.catalogUserId || ''
      const requestedCommerceKey = commerceKey(form)
      if (commerceId) commerceParams.set('comercio_id', commerceId)
      if (commercePhone) commerceParams.set('telefono', commercePhone)
      if (realtimeUid) commerceParams.set('realtime_user_uid', realtimeUid)
      if (catalogUserId) commerceParams.set('catalog_user_id', catalogUserId)

      const approvalRequest = fetch(`/api/usuario/comercio/repuestos?${approvalParams}`, {
        headers: { Authorization: `Bearer ${session.token}` },
        cache: 'no-store',
      })
      const commerceRequest = commerceId || commercePhone || realtimeUid || catalogUserId
        ? fetch(`/api/usuario/comercio/repuestos?${commerceParams}`, {
          headers: { Authorization: `Bearer ${session.token}` },
          cache: 'no-store',
        })
        : null

      // Pinta primero la bandeja global de pendientes. La carga del inventario
      // del comercio es independiente y no puede volver a ocultar una solicitud
      // de aprobación si una consulta secundaria falla o tarda demasiado.
      const approvalResponse = await approvalRequest
      const approvalBody = await approvalResponse.json().catch(() => ({}))
      if (!approvalResponse.ok || !approvalBody.ok) {
        throw new Error(approvalBody.error || 'No se pudieron cargar los repuestos pendientes.')
      }
      setRepuestos((current) => mergeRepuestos(
        current.filter((item) => item.aprobado || item.archivado),
        approvalBody.items || [],
      ))

      if (commerceRequest) {
        const commerceResponse = await commerceRequest
        const commerceBody = await commerceResponse.json().catch(() => ({}))
        if (!commerceResponse.ok || !commerceBody.ok) {
          throw new Error(commerceBody.error || 'No se pudo cargar el inventario del comercio.')
        }
        setRepuestos((current) => mergeRepuestos(current, commerceBody.items || []))
        if (requestedCommerceKey && Array.isArray(commerceBody.catalog_user_ids)) {
          setCatalogUserIdsByCommerce((current) => ({
            ...current,
            [requestedCommerceKey]: commerceBody.catalog_user_ids,
          }))
        }
      }
      setAllRepuestosPage(1)
    } catch (err) {
      setError(err.message || 'No se pudieron cargar los repuestos.')
    } finally {
      setRepuestosLoading(false)
    }
  }

  async function loadAllRepuestos() {
    setRepuestosLoading(true)
    try {
      const res = await fetch('/api/usuario/comercio/repuestos?scope=all', {
        headers: { Authorization: `Bearer ${session.token}` },
        cache: 'no-store',
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) throw new Error(body.error || 'No se pudieron cargar todos los repuestos.')
      setRepuestos(body.items || [])
      setAllRepuestosLoaded(true)
      setAllRepuestosPage(1)
    } catch (err) {
      setError(err.message || 'No se pudieron cargar todos los repuestos.')
    } finally {
      setRepuestosLoading(false)
    }
  }

  function toggleAllRepuestos() {
    const opening = !showAllRepuestos
    setShowAllRepuestos(opening)
    if (opening && !allRepuestosLoaded && !repuestosLoading) loadAllRepuestos()
  }

  // Accesos rapidos (vista movil): lleva a la seccion, abriendola antes si esta colapsada.
  function scrollToRef(ref, delay = 0) {
    setQuickMenuOpen(false)
    window.setTimeout(() => {
      ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, delay)
  }

  function quickGoComercios() {
    setShowSidebarLists(true)
    setShowNamedList(true)
    scrollToRef(sidebarRef, 60)
  }

  function quickGoAllRepuestos() {
    if (!showAllRepuestos) {
      setShowAllRepuestos(true)
      if (!allRepuestosLoaded && !repuestosLoading) loadAllRepuestos()
    }
    scrollToRef(allRepuestosSectionRef, 60)
  }

  function quickGoInventario() {
    setShowSalesInventory(true)
    scrollToRef(salesInventoryRef, 60)
  }

  function quickGoEstadisticas() {
    if (!showHomeAnalytics) toggleHomeAnalytics()
    setQuickMenuOpen(false)
    window.setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 60)
  }

  async function saveCommerce() {
    setError('')
    setMessage('')
    if (!session?.token) {
      setError('Sesion invalida.')
      return
    }
    if (!authorized) {
      setError('Tu solicitud aun esta en espera de autorizacion.')
      return
    }
    if (!fieldReady(form.nombre_comercio)) {
      setError('Escribe el nombre del comercio.')
      setActivePanel('comercio')
      return
    }

    setSaving(true)
    try {
      const data = new FormData()
      data.append('dia', selectedDay)
      data.append('comercio_id', selectedCommerceId || form.comercio_id || '')
      data.append('realtime_user_uid', form.realtime_user_uid || '')
      data.append('nombre_comercio', form.nombre_comercio)
      data.append('whatsapp', form.whatsapp)
      data.append('direccion', form.comercio_direccion)
      data.append('tipo_vehiculo', form.tipo_vehiculo)
      data.append('foto_url', form.comercio_foto_url || '')
      data.append('lista_ventas_repuestos', form.lista_ventas_repuestos.join('\n'))
      data.append('marcas_carro', JSON.stringify(form.marcas_carro))
      data.append('marcas_moto', JSON.stringify(form.marcas_moto))
      if (form.comercio_lat != null && form.comercio_lng != null) {
        data.append('lat', String(form.comercio_lat))
        data.append('lng', String(form.comercio_lng))
      }
      if (photoFile) data.append('foto', photoFile, 'fachada.jpg')

      const res = await fetch('/api/usuario/comercio/autorizacion', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.token}` },
        body: data,
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) throw new Error(body.error || 'No se pudo guardar el comercio.')

      const savedCommerce = mergeDayData(body.comercio)
      const savedId = body.comercio_id || savedCommerce.comercio_id
      setGlobalComerciosPorDia((current) => ({
        ...(current || {}),
        [selectedDay]: {
          ...(current?.[selectedDay] || {}),
          dia: selectedDay,
          comercio_actual_id: savedId,
          comercios: {
            ...(current?.[selectedDay]?.comercios || {}),
            [savedId]: savedCommerce,
          },
        },
      }))
      setSelectedCommerceId(savedId)
      setForm(savedCommerce)
      setPhotoFile(null)
      setMessage(`Comercio guardado para ${dayLabel}.`)
    } catch (err) {
      setError(err.message || 'No se pudo guardar el comercio.')
    } finally {
      setSaving(false)
    }
  }

  async function createRepuesto(event) {
    event.preventDefault()
    setError('')
    setMessage('')
    if (!currentVenta) {
      setError('Crea o selecciona una venta antes de cargar repuestos.')
      setActivePanel('ventas')
      return
    }
    if (!selectedCommerceId) {
      setError('Guarda este comercio antes de crear repuestos.')
      setActivePanel('comercio')
      return
    }
    if (!commerceCanPublish) {
      setError('Este comercio necesita estar registrado, tener una cuenta vinculada y una cédula aprobada antes de crear repuestos.')
      setActivePanel('comercio')
      return
    }
    if (!repuestoForm.marca || !repuestoForm.modelo.trim() || !repuestoForm.nombre.trim()) {
      setError('Completa marca, modelo y nombre del repuesto.')
      return
    }
    setRepuestoSaving(true)
    try {
      const res = await fetch('/api/usuario/comercio/repuestos', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          ...repuestoForm,
          comercio_id: selectedCommerceId || form.comercio_id || '',
          telefono: form.whatsapp,
          dia: selectedDay,
          venta: currentVenta,
          tipo_vehiculo: form.tipo_vehiculo,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) throw new Error(body.error || 'No se pudo guardar el repuesto.')

      let fotos = body.item.fotos || []
      const createdItem = { ...body.item, fotos }
      setRepuestos((items) => [createdItem, ...items.filter((item) => item.id !== createdItem.id)])
      window.setTimeout(() => {
        pendingRepuestosRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      }, 50)

      if (pendingRepuestoPhotos.length > 0) {
        const newId = body.item.id
        for (const photo of pendingRepuestoPhotos) {
          try {
            const prepared = await prepareImageForUpload(photo.file)
            if (prepared.size > MAX_UPLOADED_IMAGE_SIZE) continue
            const data = new FormData()
            data.append('id', newId)
            data.append('foto', prepared, 'repuesto.jpg')
            const fotoRes = await fetch('/api/usuario/comercio/repuestos/foto', {
              method: 'POST',
              headers: { Authorization: `Bearer ${session.token}` },
              body: data,
            })
            const fotoBody = await fotoRes.json().catch(() => ({}))
            if (fotoRes.ok && fotoBody.ok) {
              fotos = fotoBody.fotos
              setRepuestos((items) => items.map((item) => (
                item.id === newId ? { ...item, fotos } : item
              )))
            }
          } catch {
            // Si una foto falla, continuamos con las demas.
          }
        }
      }

      clearPendingRepuestoPhotos()
      setRepuestoForm({ ...EMPTY_REPUESTO, marca: repuestoForm.marca })
      setMessage('Repuesto creado. Puedes aprobarlo para publicarlo en el catalogo.')
    } catch (err) {
      setError(err.message || 'No se pudo guardar el repuesto.')
    } finally {
      setRepuestoSaving(false)
    }
  }

  function addPendingRepuestoPhoto(file) {
    setError('')
    if (!file) return
    if (!file.type.startsWith('image/') || file.size > MAX_SOURCE_IMAGE_SIZE) {
      setError('Selecciona una imagen valida de hasta 20 MB.')
      return
    }
    if (pendingRepuestoPhotos.length >= 4) {
      setError('Maximo 4 fotos por repuesto.')
      return
    }
    setPendingRepuestoPhotos((current) => [...current, { file, url: URL.createObjectURL(file) }])
  }

  function removePendingRepuestoPhoto(index) {
    setPendingRepuestoPhotos((current) => {
      const removed = current[index]
      if (removed) URL.revokeObjectURL(removed.url)
      return current.filter((_, i) => i !== index)
    })
  }

  function clearPendingRepuestoPhotos() {
    setPendingRepuestoPhotos((current) => {
      current.forEach((photo) => URL.revokeObjectURL(photo.url))
      return []
    })
  }

  async function uploadRepuestoPhoto(item, file) {
    setError('')
    setMessage('')
    if (!file) return
    if (!file.type.startsWith('image/') || file.size > MAX_SOURCE_IMAGE_SIZE) {
      setError('Selecciona una imagen valida de hasta 20 MB.')
      return
    }
    if ((item.fotos || []).length >= 4) {
      setError('Maximo 4 fotos por repuesto.')
      return
    }
    setUploadingPhotoId(item.id)
    try {
      // Misma reduccion de peso que la foto del comercio antes de subir a Firebase.
      const prepared = await prepareImageForUpload(file)
      if (prepared.size > MAX_UPLOADED_IMAGE_SIZE) throw new Error('La foto no pudo reducirse lo suficiente.')
      const data = new FormData()
      data.append('id', item.id)
      data.append('source', item.source || '')
      data.append('app_uid', item.app_uid || '')
      data.append('app_pending_id', item.app_pending_id || '')
      data.append('catalogo_id', item.catalogo_id || '')
      data.append('foto', prepared, 'repuesto.jpg')
      const res = await fetch('/api/usuario/comercio/repuestos/foto', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.token}` },
        body: data,
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) throw new Error(body.error || 'No se pudo subir la foto.')
      setRepuestos((items) => items.map((it) => (it.id === item.id ? { ...it, fotos: body.fotos } : it)))
      setMessage('Foto agregada al repuesto.')
    } catch (err) {
      setError(err?.message || 'No se pudo subir la foto.')
    } finally {
      setUploadingPhotoId('')
    }
  }

  function startEditingRepuesto(item, { keepListPosition = false } = {}) {
    setEditingRepuestoId(item.id)
    setEditingRepuestoForm({
      marca: item.marca || '',
      modelo: item.modelo || '',
      anio: item.anio || '',
      nombre: item.nombre || '',
      nota: item.nota || '',
      precio: item.precio ?? '',
      tipo_vehiculo: item.tipo_vehiculo || 'carro',
    })
    setError('')
    if (!keepListPosition) setActivePanel('repuestos')
    if (!keepListPosition && item.aprobado) {
      window.setTimeout(() => {
        publishedRepuestosRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 50)
    }
  }

  async function saveRepuestoEdition() {
    setEditingRepuestoSaving(true)
    setError('')
    try {
      const target = repuestos.find((item) => item.id === editingRepuestoId)
      if (!target) throw new Error('El repuesto ya no está disponible para editar.')
      const res = await fetch('/api/usuario/comercio/repuestos', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
        body: JSON.stringify({
          action: 'update',
          id: editingRepuestoId,
          source: target.source || '',
          app_uid: target.app_uid || '',
          app_pending_id: target.app_pending_id || '',
          catalogo_id: target.catalogo_id || '',
          venta: target.venta || '',
          ...editingRepuestoForm,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) throw new Error(body.error || 'No se pudo editar el repuesto.')
      setRepuestos((items) => items.map((item) => (
        item.id === editingRepuestoId ? { ...item, ...body.item } : item
      )))
      setEditingRepuestoId('')
      setMessage('Información del repuesto actualizada.')
    } catch (err) {
      setError(err.message || 'No se pudo editar el repuesto.')
    } finally {
      setEditingRepuestoSaving(false)
    }
  }

  async function removeRepuestoPhoto(item, url) {
    setRemovingPhotoUrl(url)
    setError('')
    try {
      const res = await fetch('/api/usuario/comercio/repuestos/foto', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
        body: JSON.stringify({
          id: item.id,
          url,
          source: item.source || '',
          app_uid: item.app_uid || '',
          app_pending_id: item.app_pending_id || '',
          catalogo_id: item.catalogo_id || '',
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) throw new Error(body.error || 'No se pudo quitar la foto.')
      setRepuestos((items) => items.map((current) => (
        current.id === item.id ? { ...current, fotos: body.fotos } : current
      )))
    } catch (err) {
      setError(err.message || 'No se pudo quitar la foto.')
    } finally {
      setRemovingPhotoUrl('')
    }
  }

  async function approveRepuesto(itemArg) {
    const target = typeof itemArg === 'object' && itemArg ? itemArg : repuestos.find((r) => r.id === itemArg)
    if (!target) return
    const id = target.id
    const matchingCommerces = allGlobalCommerces.filter((commerce) => belongsToCommerce(target, commerce))
    const selectedCommerceMatches = belongsToCommerce(target, form)
      && (!target.dia || target.dia === selectedDay)
    const linkedCommerce = selectedCommerceMatches
      ? { ...form, comercio_id: selectedCommerceId || form.comercio_id }
      : matchingCommerces.find((commerce) => commerce.dia === target.dia) || matchingCommerces[0]
    const approvalCommerceId = linkedCommerce?.comercio_id || target.comercio_id || ''
    const approvalDay = linkedCommerce?.dia || target.dia || selectedDay
    setError('')
    setMessage('')
    try {
      const res = await fetch('/api/usuario/comercio/repuestos', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          id,
          source: target.source || '',
          app_uid: target.app_uid || '',
          app_pending_id: target.app_pending_id || '',
          comercio_id: approvalCommerceId,
          dia: approvalDay,
          venta: target.venta || currentVenta,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) throw new Error(body.error || 'No se pudo aprobar el repuesto.')
      setRepuestos((items) => items.map((item) => (
        item.id === id
          ? {
            ...item,
            aprobado: true,
            comercio_id: approvalCommerceId,
            dia: approvalDay,
            venta: item.venta || currentVenta,
            catalogo_id: body.catalogo_id || item.catalogo_id,
          }
          : item
      )))
      setMessage('Repuesto aprobado y publicado en el catalogo.')
    } catch (err) {
      setError(err.message || 'No se pudo aprobar el repuesto.')
    }
  }

  async function archiveRepuesto(item) {
    setArchivingRepuestoId(item.id)
    setError('')
    setMessage('')
    try {
      const res = await fetch('/api/usuario/comercio/repuestos', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ action: 'archive', id: item.id }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) throw new Error(body.error || 'No se pudo archivar el repuesto.')
      setRepuestos((items) => items.map((current) => (
        current.id === item.id ? { ...current, archivado: true } : current
      )))
      if (editingRepuestoId === item.id) setEditingRepuestoId('')
      setMessage('Repuesto archivado. Ya no aparece como pendiente.')
    } catch (err) {
      setError(err.message || 'No se pudo archivar el repuesto.')
    } finally {
      setArchivingRepuestoId('')
    }
  }

  async function restoreRepuesto(item) {
    setRestoringRepuestoId(item.id)
    setError('')
    setMessage('')
    try {
      const res = await fetch('/api/usuario/comercio/repuestos', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ action: 'restore', id: item.id }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) throw new Error(body.error || 'No se pudo mover el repuesto a pendientes.')
      setRepuestos((items) => items.map((current) => (
        current.id === item.id ? { ...current, archivado: false } : current
      )))
      setMessage('Repuesto movido nuevamente a pendientes de aprobación.')
    } catch (err) {
      setError(err.message || 'No se pudo mover el repuesto a pendientes.')
    } finally {
      setRestoringRepuestoId('')
    }
  }

  async function toggleCatalogVisibility(item) {
    const oculto = !item.catalogo_oculto
    setVisibilityRepuestoId(item.id)
    setError('')
    setMessage('')
    try {
      const res = await fetch('/api/usuario/comercio/repuestos', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          action: 'visibility',
          id: item.id,
          source: item.source || '',
          catalogo_id: item.catalogo_id || '',
          oculto,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) throw new Error(body.error || 'No se pudo cambiar la visibilidad del repuesto.')
      setRepuestos((items) => items.map((current) => (
        current.id === item.id ? { ...current, catalogo_oculto: oculto } : current
      )))
      setMessage(oculto
        ? 'Repuesto ocultado. Ya no aparece en el catálogo público.'
        : 'Repuesto visible nuevamente en el catálogo público.')
    } catch (err) {
      setError(err.message || 'No se pudo cambiar la visibilidad del repuesto.')
    } finally {
      setVisibilityRepuestoId('')
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100">
        <span className="h-8 w-8 animate-spin rounded-full border-2 border-amber-400/30 border-t-amber-400" />
      </div>
    )
  }

  if (!authorized) {
    return (
      <div className="min-h-screen bg-slate-100 text-slate-950">
        <nav className="border-b border-slate-200 bg-[#20263a] px-5 py-4 text-white">
          <div className="mx-auto flex max-w-5xl items-center justify-between">
            <h1 className="text-xl font-extrabold">Comercio autorizado</h1>
            <Link href="/usuario/opciones" className="rounded-lg bg-white/10 px-3 py-2 text-sm font-bold">Volver</Link>
          </div>
        </nav>
        <main className="mx-auto flex min-h-[calc(100vh-72px)] max-w-md items-center px-5">
          <section className="w-full rounded-lg border border-slate-200 bg-white p-6 text-center shadow-sm">
            <StatusPill tone="warn">Solicitud enviada</StatusPill>
            <h2 className="mt-3 text-2xl font-extrabold">Espera autorizacion</h2>

          </section>
        </main>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-950">
      <nav className="border-b border-slate-200 bg-[#20263a] px-4 py-3 text-white sm:py-4">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase text-amber-300 sm:text-xs">Panel de comercio</p>
            <h1 className="text-base font-extrabold leading-tight sm:text-xl">Ventas y repuestos autorizados</h1>
          </div>
          <Link href="/usuario/opciones" className="shrink-0 rounded-lg bg-white/10 px-3 py-2 text-sm font-bold">Volver</Link>
        </div>
      </nav>

      <main className="mx-auto grid max-w-6xl grid-cols-1 gap-5 px-4 py-5 lg:grid-cols-[320px_minmax(0,1fr)]">
        <aside ref={sidebarRef} className="min-w-0 space-y-4 scroll-mt-20">
          {(pendingInbox.groups.length > 0 || pendingInbox.orphanCount > 0) && (
            <section className="rounded-lg border border-amber-300 bg-amber-50 p-4 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-extrabold uppercase text-amber-700">Pendientes por aprobar</p>
                <StatusPill tone="warn">
                  {pendingInbox.groups.reduce((total, group) => total + group.count, 0) + pendingInbox.orphanCount}
                </StatusPill>
              </div>
              <p className="mt-1 text-[11px] font-semibold text-amber-800">Todos los días · toca un comercio para aprobar</p>
              <div className="mt-3 grid min-w-0 gap-2">
                {pendingInbox.groups.map(({ commerce }) => renderCommerceButton(commerce, true))}
              </div>
              {pendingInbox.orphanCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (!showAllRepuestos) toggleAllRepuestos()
                    setAllRepuestosFilter('pendiente')
                    setAllRepuestosPage(1)
                  }}
                  className="mt-2 w-full rounded-lg border border-dashed border-amber-400 px-3 py-2 text-left text-xs font-extrabold text-amber-800"
                >
                  {pendingInbox.orphanCount} sin comercio en el panel · ver en Repuestos (todos)
                </button>
              )}
            </section>
          )}
          <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-extrabold uppercase text-slate-500">Dia de venta</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {DAYS.map((day) => (
                <SoftButton
                  key={day.key}
                  active={selectedDay === day.key}
                  onClick={() => setSelectedDay(day.key)}
                  className="min-h-10 px-2"
                >
                  {day.label}
                </SoftButton>
              ))}
            </div>
            <div className="mt-4 border-t border-slate-200 pt-4">
              <label htmlFor="commerce-search" className="text-xs font-extrabold uppercase text-slate-500">
                Buscar comercio
              </label>
              <input
                id="commerce-search"
                type="search"
                value={commerceSearch}
                onChange={(event) => setCommerceSearch(event.target.value)}
                placeholder="Escribe parte del nombre"
                autoComplete="off"
                className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-950 outline-none transition placeholder:text-slate-400 focus:border-amber-400 focus:ring-2 focus:ring-amber-200"
              />
              {commerceSearchTerm && (
                <div className="mt-3 grid min-w-0 gap-2" aria-live="polite">
                  {searchedCommerces.length > 0 ? (
                    searchedCommerces.map((commerce) => renderCommerceButton(commerce, true))
                  ) : (
                    <p className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500">
                      No se encontraron comercios con ese nombre.
                    </p>
                  )}
                </div>
              )}
            </div>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-extrabold uppercase text-slate-500">Comercio activo</p>
                <h2 className="mt-1 text-lg font-extrabold">{form.nombre_comercio || 'Sin comercio'}</h2>
              </div>
              <StatusPill tone={pendingApprovalCount ? 'warn' : 'good'}>
                {pendingApprovalCount}
              </StatusPill>
            </div>
            <div className="mt-4 grid gap-2">
              <PrimaryButton onClick={resetCurrentDay}>+ Nuevo comercio</PrimaryButton>
              <SoftButton active={showSidebarLists} onClick={() => setShowSidebarLists((prev) => !prev)}>
                {showSidebarLists ? 'Ocultar listas de comercios' : 'Mostrar listas de comercios'}
              </SoftButton>
              <SoftButton active={showAllRepuestos} onClick={toggleAllRepuestos}>
                {showAllRepuestos ? 'Ocultar repuestos' : 'Repuestos (todos)'}
              </SoftButton>
              <SoftButton active={showUserControl} onClick={() => setShowUserControl((prev) => !prev)}>
                {showUserControl ? 'Ocultar control de usuarios' : 'Control de usuarios'}
              </SoftButton>
              <SoftButton active={showHomeAnalytics} onClick={toggleHomeAnalytics}>
                {showHomeAnalytics ? 'Ocultar estadísticas' : 'Ver estadísticas'}
              </SoftButton>
            </div>
            {showSidebarLists && (
            <div className="mt-4 border-t border-slate-200 pt-4">
              {registeredCommerces.length > 0 && (
                <div className="mb-5 border-b border-dashed border-slate-300 pb-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="text-xs font-extrabold uppercase tracking-wide text-slate-500">
                      Comercios registrados ({registeredCommerces.length})
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowRegisteredList((prev) => !prev)}
                      className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-extrabold text-slate-600 transition hover:border-amber-300 hover:text-slate-900"
                    >
                      {showRegisteredList ? 'Ocultar' : 'Mostrar'}
                    </button>
                  </div>
                  <p className="mb-2 text-[11px] font-semibold text-slate-500">
                    Válidos por tener al menos un repuesto publicado · {registeredCommerces.filter((item) => !item.identity_verification?.verified).length} con nota de cédula
                  </p>
                  {showRegisteredList && (
                    <div className="grid gap-2">
                      {registeredCommerces.map((item) => renderRegisteredButton(item))}
                    </div>
                  )}
                </div>
              )}
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-xs font-extrabold uppercase tracking-wide text-slate-500">
                  Seleccionar comercio ({namedCommerces.length})
                </p>
                <button
                  type="button"
                  onClick={() => setShowNamedList((prev) => !prev)}
                  className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-extrabold text-slate-600 transition hover:border-amber-300 hover:text-slate-900"
                >
                  {showNamedList ? 'Ocultar' : 'Mostrar'}
                </button>
              </div>
              {showNamedList && (
                visibleCommerces.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500">
                    No hay comercios para este dia.
                  </p>
                ) : (
                  <div className="grid gap-2">
                    {namedCommerces.map((commerce) => renderCommerceButton(commerce))}
                  </div>
                )
              )}

              {badWhatsappCommerces.length > 0 && (
                <div className="mt-5 border-t border-dashed border-slate-300 pt-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="text-xs font-extrabold uppercase tracking-wide text-amber-600">
                      Sin WhatsApp correcto ({badWhatsappCommerces.length})
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowBadWhatsappList((prev) => !prev)}
                      className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-extrabold text-slate-600 transition hover:border-amber-300 hover:text-slate-900"
                    >
                      {showBadWhatsappList ? 'Ocultar' : 'Mostrar'}
                    </button>
                  </div>
                  {showBadWhatsappList && (
                    <div className="grid gap-2">
                      {badWhatsappCommerces.map((commerce) => renderCommerceButton(commerce))}
                    </div>
                  )}
                </div>
              )}

              {namelessCommerces.length > 0 && (
                <div className="mt-5 border-t border-dashed border-slate-300 pt-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="text-xs font-extrabold uppercase tracking-wide text-slate-500">
                      Comercios sin nombre ({namelessCommerces.length})
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowNamelessList((prev) => !prev)}
                      className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-extrabold text-slate-600 transition hover:border-amber-300 hover:text-slate-900"
                    >
                      {showNamelessList ? 'Ocultar' : 'Mostrar'}
                    </button>
                  </div>
                  {showNamelessList && (
                    <div className="grid gap-2">
                      {namelessCommerces.map((commerce) => renderCommerceButton(commerce))}
                    </div>
                  )}
                </div>
              )}
            </div>
            )}
          </section>
        </aside>

        <div className="flex min-w-0 flex-col gap-5">
          {showUserControl && <ControlUsuarios token={session?.token} />}

          {showHomeAnalytics && (
          <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-extrabold uppercase text-amber-600">Página principal pública</p>
                <h2 className="text-xl font-extrabold">Visitas y tiempo promedio</h2>
              </div>
              <SoftButton onClick={loadHomeAnalytics} disabled={homeAnalyticsLoading}>
                {homeAnalyticsLoading ? 'Cargando...' : 'Actualizar estadísticas'}
              </SoftButton>
            </div>

            {homeAnalytics.length === 0 ? (
              <p className="mt-4 rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500">
                {homeAnalyticsLoading ? 'Cargando estadísticas...' : 'Todavía no hay visitas registradas.'}
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[440px] border-separate border-spacing-0 text-left text-sm">
                  <thead>
                    <tr className="text-xs uppercase tracking-wide text-slate-500">
                      <th className="border-b border-slate-200 px-3 py-2">Día</th>
                      <th className="border-b border-slate-200 px-3 py-2 text-right">Visitas</th>
                      <th className="border-b border-slate-200 px-3 py-2 text-right">Tiempo promedio</th>
                    </tr>
                  </thead>
                  <tbody>
                    {homeAnalytics.map((item) => (
                      <tr key={item.day}>
                        <td className="border-b border-slate-100 px-3 py-3 font-bold text-slate-800">{formatAnalyticsDay(item.day)}</td>
                        <td className="border-b border-slate-100 px-3 py-3 text-right font-extrabold text-slate-950">{item.visits}</td>
                        <td className="border-b border-slate-100 px-3 py-3 text-right font-bold text-slate-700">{formatVisitDuration(item.average_duration_seconds)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          )}

          {error && <p className="rounded-lg border border-red-100 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
          {message && <p className="rounded-lg border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{message}</p>}

          {showAllRepuestos && (
            <section ref={allRepuestosSectionRef} className="min-w-0 scroll-mt-20 overflow-hidden rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-extrabold uppercase text-amber-600">Todos los comercios</p>
                  <h2 className="text-xl font-extrabold">Repuestos por estado</h2>
                </div>
                <SoftButton onClick={loadAllRepuestos} disabled={repuestosLoading}>
                  {repuestosLoading ? 'Cargando...' : 'Actualizar'}
                </SoftButton>
              </div>

              <div className="mt-3 inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
                {[['todos', 'Todos'], ['pendiente', 'Pendientes'], ['aprobado', 'Aprobados'], ['archivado', 'Archivados']].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setAllRepuestosFilter(key)
                      setAllRepuestosPage(1)
                    }}
                    className={`h-9 rounded-md px-4 text-sm font-extrabold ${allRepuestosFilter === key ? 'bg-[#20263a] text-white' : 'text-slate-600'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="mt-4 grid gap-3">
                {allRepuestosFiltered.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500">
                    No hay repuestos para mostrar.
                  </p>
                ) : allRepuestosPageItems.map((item) => (
                  <article key={item.id} className="rounded-lg border border-slate-200 p-3">
                    {editingRepuestoId === item.id ? (
                      <div className="grid gap-2">
                        <div>
                          <p className="text-xs font-extrabold uppercase tracking-wide text-amber-700">
                            {item.aprobado ? 'Editar publicación' : 'Editar antes de aprobar'}
                          </p>
                          {!item.aprobado && (
                            <p className="mt-1 text-xs text-slate-500">
                              Revisa estos datos: serán los que aparecerán en el catálogo al aprobar.
                            </p>
                          )}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <input value={editingRepuestoForm.marca} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, marca: event.target.value.slice(0, 60) }))} placeholder="Marca" className="min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                          <input value={editingRepuestoForm.modelo} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, modelo: event.target.value.slice(0, 80) }))} placeholder="Modelo" className="min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <input value={editingRepuestoForm.anio} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, anio: event.target.value.slice(0, 20) }))} placeholder="Año (opcional)" className="min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                          <input value={editingRepuestoForm.precio} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, precio: event.target.value.slice(0, 40) }))} placeholder="Precio" className="min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                        </div>
                        <input value={editingRepuestoForm.nombre} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, nombre: event.target.value.slice(0, 120) }))} placeholder="Nombre del repuesto" className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                        <textarea value={editingRepuestoForm.nota} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, nota: event.target.value.slice(0, 500) }))} placeholder="Referencia, estado, compatibilidad o garantía" rows={2} className="resize-none rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                        <div className="flex gap-2">
                          <SoftButton onClick={() => setEditingRepuestoId('')} disabled={editingRepuestoSaving} className="flex-1">Cancelar</SoftButton>
                          <PrimaryButton onClick={saveRepuestoEdition} disabled={editingRepuestoSaving} className="flex-1">{editingRepuestoSaving ? 'Guardando...' : 'Guardar cambios'}</PrimaryButton>
                        </div>
                      </div>
                    ) : (
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-extrabold text-slate-900">{item.nombre}</h3>
                          <StatusPill tone={item.catalogo_oculto ? 'warn' : item.aprobado ? 'good' : 'warn'}>
                            {item.catalogo_oculto ? 'Oculto' : item.aprobado ? 'Publicado' : item.archivado ? 'Archivado' : 'Pendiente'}
                          </StatusPill>
                          {isAppPending(item) && <StatusPill>App móvil</StatusPill>}
                          {isAppPending(item) && item.app_association_status === 'sin_comercio' && (
                            <StatusPill tone="warn">Sin comercio vinculado</StatusPill>
                          )}
                          {isBotPending(item) && <StatusPill>Bot WhatsApp</StatusPill>}
                        </div>
                        <p className="mt-1 text-xs font-bold text-amber-700">
                          {commerceNameForItem(item)} · {item.comercio_whatsapp || item.telefono || 'Sin WhatsApp'}
                        </p>
                        <p className="mt-1 text-sm text-slate-600">
                          {[item.marca, item.modelo, item.anio].filter(Boolean).join(' · ') || 'Sin compatibilidad'}
                        </p>
                        {item.nota && <p className="mt-1 text-sm text-slate-500">{item.nota}</p>}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                        <span className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-extrabold text-slate-800">
                          {formatPrecio(item.precio)}
                        </span>
                        {!item.archivado && (
                          <SoftButton onClick={() => startEditingRepuesto(item, { keepListPosition: true })} className="flex-1 sm:flex-none">
                            {item.aprobado ? 'Editar publicación' : 'Editar antes de aprobar'}
                          </SoftButton>
                        )}
                        {item.aprobado ? (
                          <DangerButton
                            onClick={() => toggleCatalogVisibility(item)}
                            disabled={visibilityRepuestoId === item.id}
                            className="flex-1 sm:flex-none"
                          >
                            {visibilityRepuestoId === item.id
                              ? 'Guardando...'
                              : item.catalogo_oculto ? 'Mostrar en catálogo' : 'Ocultar del catálogo'}
                          </DangerButton>
                        ) : (
                          <PrimaryButton onClick={() => approveRepuesto(item)} disabled={item.archivado} className="flex-1 sm:flex-none">
                            {item.archivado ? 'Archivado' : 'Aprobar publicacion'}
                          </PrimaryButton>
                        )}
                      </div>
                    </div>
                    )}

                    <RepuestoFotos
                      fotos={item.fotos || []}
                      uploading={uploadingPhotoId === item.id}
                      removingUrl={removingPhotoUrl}
                      onPick={!item.archivado ? (file) => uploadRepuestoPhoto(item, file) : undefined}
                      onRemove={!item.archivado ? (url) => removeRepuestoPhoto(item, url) : undefined}
                    />
                  </article>
                ))}
              </div>

              {allRepuestosFiltered.length > 0 && (
                <nav className="mt-4 flex flex-col gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center sm:justify-between" aria-label="Paginación de repuestos">
                  <p className="text-sm font-semibold text-slate-500">
                    Mostrando {allRepuestosPageStart + 1}–{Math.min(allRepuestosPageStart + ALL_REPUESTOS_PAGE_SIZE, allRepuestosFiltered.length)} de {allRepuestosFiltered.length}
                  </p>
                  <div className="flex items-center gap-2">
                    <SoftButton
                      onClick={() => setAllRepuestosPage(Math.max(1, allRepuestosCurrentPage - 1))}
                      disabled={allRepuestosCurrentPage === 1}
                    >
                      Anterior
                    </SoftButton>
                    <span className="min-w-24 text-center text-sm font-extrabold text-slate-700" aria-current="page">
                      Página {allRepuestosCurrentPage} de {allRepuestosTotalPages}
                    </span>
                    <SoftButton
                      onClick={() => setAllRepuestosPage(Math.min(allRepuestosTotalPages, allRepuestosCurrentPage + 1))}
                      disabled={allRepuestosCurrentPage === allRepuestosTotalPages}
                    >
                      Siguiente
                    </SoftButton>
                  </div>
                </nav>
              )}
            </section>
          )}

          {activePanel === 'comercios' && (
            <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-extrabold uppercase text-amber-600">Comercios de {dayLabel}</p>
                  <h2 className="text-xl font-extrabold">Selecciona un comercio</h2>
                  <p className="mt-1 text-sm text-slate-500">
                    Usa la lista en “Comercio activo” para elegir el comercio que quieres editar.
                  </p>
                </div>
                <PrimaryButton onClick={resetCurrentDay}>Agregar comercio</PrimaryButton>
              </div>
            </section>
          )}

          <section ref={commerceInfoRef} className="order-1 scroll-mt-24 rounded-lg border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-extrabold uppercase text-amber-600">Datos para {dayLabel}</p>
                  <h2 className="text-2xl font-extrabold">Informacion del comercio</h2>
                </div>
                <div className="flex gap-2">
                  <StatusPill tone={fieldReady(form.nombre_comercio) ? 'good' : 'warn'}>
                    {fieldReady(form.nombre_comercio) ? 'Completo' : 'Pendiente'}
                  </StatusPill>
                  <StatusPill tone={locationReady ? 'good' : 'neutral'}>{locationReady ? 'Ubicado' : 'Sin mapa'}</StatusPill>
                  <StatusPill tone={commerceCanPublish ? 'good' : commerceCedulaPending ? 'warn' : 'neutral'}>
                    {commerceCanPublish
                      ? 'Puede publicar'
                      : commerceCedulaPending
                        ? 'Cédula en revisión'
                        : !commerceCedulaVerified
                          ? 'Cédula no verificada'
                          : commerceEligibility.authorizedCommerce === false || commerceEligibility.commerceAuthorized === false
                            ? 'Comercio no registrado'
                            : commerceEligibility.linkedAppAccount === false
                              ? 'Sin cuenta vinculada'
                              : 'No puede publicar'}
                  </StatusPill>
                </div>
              </div>
            </div>

            <div className="grid gap-5 p-4 lg:grid-cols-[240px_minmax(0,1fr)]">
              <label className="block cursor-pointer rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 hover:border-amber-400">
                <span className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-lg bg-white">
                  {photoSrc ? (
                    <Image src={photoSrc} alt="Foto del comercio" fill unoptimized className="object-contain p-1" />
                  ) : (
                    <span className="text-sm font-bold text-slate-500">Agregar foto</span>
                  )}
                </span>
                <span className="mt-3 flex items-center justify-center rounded-lg bg-white px-3 py-2 text-sm font-extrabold text-slate-800">
                  {photoSrc ? 'Cambiar foto' : 'Subir foto'}
                </span>
                <input type="file" accept="image/jpeg,image/png,image/webp" onChange={selectPhoto} className="hidden" />
              </label>

              <div className="grid gap-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1.5">
                    <span className="text-sm font-bold text-slate-700">Nombre del comercio</span>
                    <input
                      value={form.nombre_comercio}
                      onChange={(event) => setField('nombre_comercio', event.target.value.slice(0, 120))}
                      placeholder="Ej: Repuestos Merida"
                      className="h-11 rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-amber-400"
                    />
                  </label>
                  <label className="grid gap-1.5">
                    <span className="text-sm font-bold text-slate-700">WhatsApp <span className="font-semibold text-slate-400">(opcional)</span></span>
                    <input
                      value={form.whatsapp}
                      onChange={(event) => setCommerceWhatsapp(event.target.value.replace(/\D/g, '').slice(0, 15))}
                      onBlur={(event) => loadCommerceForWhatsapp(event.target.value)}
                      inputMode="tel"
                      placeholder="58412... (opcional)"
                      className="h-11 rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-amber-400"
                    />
                  </label>
                </div>

                <label className="grid gap-1.5">
                  <span className="text-sm font-bold text-slate-700">Referencia o direccion</span>
                  <textarea
                    value={form.comercio_direccion}
                    onChange={(event) => setField('comercio_direccion', event.target.value.slice(0, 220))}
                    placeholder={`Referencia para ${dayLabel}`}
                    rows={3}
                    className="resize-none rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-amber-400"
                  />
                </label>

                <div className="flex justify-end">
                  <SoftButton onClick={() => setMapOpen(true)} className="w-full sm:w-auto">
                    {locationReady ? 'Cambiar ubicacion' : 'Agregar ubicacion'}
                  </SoftButton>
                </div>

                {locationReady && (
                  <MiniLocationMap lat={form.comercio_lat} lng={form.comercio_lng} />
                )}
              </div>
            </div>

            <div className="border-t border-slate-200 p-4">
              <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-extrabold text-slate-800">Marcas que atiende</p>
                  <p className="text-xs text-slate-500">Usa el boton Carro/Moto arriba para cambiar la lista visible.</p>
                </div>
                <StatusPill>{allSelectedBrands.length} marcas</StatusPill>
              </div>

              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="text-xs font-extrabold uppercase tracking-wide text-slate-500">
                  {form.tipo_vehiculo === 'moto' ? 'Marcas de moto' : 'Marcas de carro'}
                </p>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600">
                  {selectedBrands.length}
                </span>
              </div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {brands.map((brand) => {
                  const active = selectedBrands.includes(brand.name)
                  return (
                    <button
                      key={`${form.tipo_vehiculo}-${brand.name}`}
                      type="button"
                      onClick={() => toggleBrand(brand.name)}
                      title={brand.name}
                      className={`flex h-[86px] w-[88px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg border bg-white px-1 text-[10px] font-bold transition ${
                        active ? 'border-[#20263a] ring-2 ring-amber-300' : 'border-slate-200 hover:border-amber-300'
                      }`}
                    >
                      <span className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200">
                        <Image src={brand.icon} alt="" width={30} height={30} className="h-7 w-7 object-contain" />
                      </span>
                      <span className="w-full text-center leading-tight text-slate-600 line-clamp-2">{brand.name}</span>
                    </button>
                  )
                })}
              </div>

              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-extrabold uppercase tracking-wide text-slate-500">Seleccionadas</p>
                {allSelectedBrands.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">Ninguna marca seleccionada.</p>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {allSelectedBrands.map((brand) => (
                      <button
                        key={`${brand.type}-${brand.name}`}
                        type="button"
                        onClick={() => toggleBrand(brand.name, brand.type === 'Moto' ? 'moto' : 'carro')}
                        className="rounded-full bg-white px-3 py-1.5 text-xs font-extrabold text-slate-800 shadow-sm ring-1 ring-slate-200 hover:bg-red-50 hover:text-red-700"
                        title="Quitar marca"
                      >
                        {brand.name} · {brand.type}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-3 border-t border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-slate-500">Guarda el comercio despues de cambiar datos, ventas o marcas.</p>
              <PrimaryButton onClick={saveCommerce} disabled={saving || preparingPhoto} className="w-full sm:w-auto sm:min-w-64">
                {preparingPhoto ? 'Preparando foto...' : saving ? 'Guardando...' : `Guardar comercio para ${dayLabel}`}
              </PrimaryButton>
            </div>
          </section>

          <section ref={publishedRepuestosRef} className="order-5 scroll-mt-24 rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-extrabold uppercase text-emerald-700">Catálogo del comercio</p>
                <h2 className="text-xl font-extrabold">Repuestos publicados</h2>
                <p className="mt-1 text-sm text-slate-500">Edita la publicación o escóndela temporalmente sin borrarla.</p>
              </div>
              <div className="flex items-center gap-2">
                <StatusPill tone="good">
                  {repuestosPublicados.filter((item) => !item.catalogo_oculto).length} visibles
                </StatusPill>
                {repuestosPublicados.some((item) => item.catalogo_oculto) && (
                  <StatusPill tone="warn">
                    {repuestosPublicados.filter((item) => item.catalogo_oculto).length} ocultos
                  </StatusPill>
                )}
              </div>
            </div>

            <div className="mt-4 grid gap-3">
              {repuestosPublicados.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500">
                  Este comercio todavía no tiene repuestos publicados en el catálogo.
                </p>
              ) : repuestosPublicados.map((item) => (
                <article key={item.id} className={`rounded-lg border p-3 ${item.catalogo_oculto ? 'border-amber-200 bg-amber-50/50' : 'border-slate-200'}`}>
                  {editingRepuestoId === item.id ? (
                    <div className="grid gap-2">
                      <div className="flex items-center justify-between gap-3">
                        <p className="text-xs font-extrabold uppercase tracking-wide text-amber-700">Editar publicación</p>
                        <StatusPill tone={item.catalogo_oculto ? 'warn' : 'good'}>
                          {item.catalogo_oculto ? 'Oculto' : 'Visible'}
                        </StatusPill>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input value={editingRepuestoForm.marca} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, marca: event.target.value.slice(0, 60) }))} placeholder="Marca del vehículo" className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
                        <input value={editingRepuestoForm.modelo} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, modelo: event.target.value.slice(0, 160) }))} placeholder="Modelo" className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input value={editingRepuestoForm.anio} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, anio: event.target.value.slice(0, 20) }))} placeholder="Año (opcional)" className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
                        <input value={editingRepuestoForm.precio} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, precio: event.target.value.slice(0, 40) }))} placeholder="Precio" className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
                      </div>
                      <input value={editingRepuestoForm.nombre} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, nombre: event.target.value.slice(0, 120) }))} placeholder="Nombre del repuesto" className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
                      <textarea value={editingRepuestoForm.nota} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, nota: event.target.value.slice(0, 500) }))} placeholder="Referencia, estado, compatibilidad o garantía" rows={2} className="resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <SoftButton onClick={() => setEditingRepuestoId('')} disabled={editingRepuestoSaving} className="flex-1">Cancelar</SoftButton>
                        <PrimaryButton onClick={saveRepuestoEdition} disabled={editingRepuestoSaving} className="flex-1">
                          {editingRepuestoSaving ? 'Guardando...' : 'Guardar cambios'}
                        </PrimaryButton>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-extrabold text-slate-900">{item.nombre}</h3>
                          <StatusPill tone={item.catalogo_oculto ? 'warn' : 'good'}>
                            {item.catalogo_oculto ? 'Oculto' : 'Publicado'}
                          </StatusPill>
                        </div>
                        <p className="mt-1 text-sm text-slate-600">
                          {[item.marca, item.modelo, item.anio].filter(Boolean).join(' · ') || 'Sin compatibilidad'}
                        </p>
                        {item.nota && <p className="mt-1 text-sm text-slate-500">{item.nota}</p>}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                        <span className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-extrabold text-slate-800">
                          {formatPrecio(item.precio)}
                        </span>
                        <SoftButton onClick={() => startEditingRepuesto(item)}>Editar</SoftButton>
                        <DangerButton
                          onClick={() => toggleCatalogVisibility(item)}
                          disabled={visibilityRepuestoId === item.id}
                        >
                          {visibilityRepuestoId === item.id
                            ? 'Guardando...'
                            : item.catalogo_oculto ? 'Mostrar en catálogo' : 'Ocultar del catálogo'}
                        </DangerButton>
                      </div>
                    </div>
                  )}
                  <RepuestoFotos
                    fotos={item.fotos || []}
                    uploading={uploadingPhotoId === item.id}
                    removingUrl={removingPhotoUrl}
                    onPick={(file) => uploadRepuestoPhoto(item, file)}
                    onRemove={(url) => removeRepuestoPhoto(item, url)}
                  />
                </article>
              ))}
            </div>
          </section>

          <section ref={pendingSectionRef} className="order-2 scroll-mt-20 rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-extrabold uppercase text-amber-600">Pendientes del comercio</p>
                <h2 className="text-xl font-extrabold">Repuestos por aprobar</h2>
              </div>
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
                  {['carro', 'moto'].map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setField('tipo_vehiculo', type)}
                      className={`h-9 rounded-md px-4 text-sm font-extrabold capitalize ${form.tipo_vehiculo === type ? 'bg-[#20263a] text-white' : 'text-slate-600'
                        }`}
                    >
                      {type === 'carro' ? 'Carro' : 'Moto'}
                    </button>
                  ))}
                </div>
                <StatusPill tone={repuestosPendientes.length ? 'warn' : 'good'}>
                  {repuestosPendientes.length}
                </StatusPill>
                <button
                  type="button"
                  onClick={openPendingRepuestoForm}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[#20263a] text-2xl font-extrabold leading-none text-white shadow-sm transition hover:bg-[#111827]"
                  title="Agregar repuesto pendiente"
                  aria-label="Agregar repuesto pendiente"
                >
                  +
                </button>
              </div>
            </div>

            <div ref={pendingRepuestosRef} className="mt-4 grid gap-3 scroll-mt-24">
              {repuestosPendientes.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500">
                  Este comercio no tiene repuestos pendientes por aprobar.
                </p>
              ) : repuestosPendientes.map((item) => (
                <article key={item.id} className="relative rounded-lg border border-slate-200 p-3">
                  {editingRepuestoId === item.id ? (
                    <div className="grid gap-2">
                      <p className="text-xs font-extrabold uppercase tracking-wide text-amber-600">Editar repuesto</p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input value={editingRepuestoForm.marca} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, marca: event.target.value.slice(0, 60) }))} placeholder="Marca" className="min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                        <input value={editingRepuestoForm.modelo} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, modelo: event.target.value.slice(0, 80) }))} placeholder="Modelo" className="min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input value={editingRepuestoForm.anio} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, anio: event.target.value.slice(0, 20) }))} placeholder="Año (opcional)" className="min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                        <input value={editingRepuestoForm.precio} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, precio: event.target.value.slice(0, 40) }))} placeholder="Precio" className="min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                      </div>
                      <input value={editingRepuestoForm.nombre} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, nombre: event.target.value.slice(0, 120) }))} placeholder="Nombre del repuesto" className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                      <textarea value={editingRepuestoForm.nota} onChange={(event) => setEditingRepuestoForm((current) => ({ ...current, nota: event.target.value.slice(0, 500) }))} placeholder="Referencia, estado, compatibilidad o garantía" rows={2} className="resize-none rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <SoftButton onClick={() => setEditingRepuestoId('')} disabled={editingRepuestoSaving} className="flex-1">Cancelar</SoftButton>
                        <PrimaryButton onClick={saveRepuestoEdition} disabled={editingRepuestoSaving} className="flex-1">
                          {editingRepuestoSaving ? 'Guardando...' : 'Guardar editado'}
                        </PrimaryButton>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-extrabold text-slate-900">{item.nombre}</h3>
                          {isAppPending(item) && <StatusPill>App móvil</StatusPill>}
                          {isAppPending(item) && item.app_association_status === 'sin_comercio' && (
                            <StatusPill tone="warn">Sin comercio vinculado</StatusPill>
                          )}
                          {isBotPending(item) && <StatusPill>Bot WhatsApp</StatusPill>}
                        </div>
                        <p className="mt-1 text-sm text-slate-600">
                          {[item.marca, item.modelo, item.anio].filter(Boolean).join(' · ') || 'Sin compatibilidad'}
                        </p>
                        {item.nota && <p className="mt-1 text-sm text-slate-500">{item.nota}</p>}
                      </div>
                      <div className="flex items-center gap-2 sm:shrink-0">
                        <span className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-extrabold text-slate-800">
                          {formatPrecio(item.precio)}
                        </span>
                        <div className="flex flex-1 gap-2 sm:flex-none">
                          <PrimaryButton onClick={() => approveRepuesto(item)} className="flex-1 sm:flex-none">
                            Aprobar publicacion
                          </PrimaryButton>
                          {!isAppPending(item) && (
                            <SoftButton onClick={() => archiveRepuesto(item)} disabled={archivingRepuestoId === item.id} className="flex-1 sm:flex-none">
                              {archivingRepuestoId === item.id ? 'Archivando...' : 'Archivar'}
                            </SoftButton>
                          )}
                          <button type="button" onClick={() => startEditingRepuesto(item)} className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-extrabold text-slate-700 shadow-sm transition hover:border-amber-300">
                            Editar
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                  <RepuestoFotos
                    fotos={item.fotos || []}
                    uploading={uploadingPhotoId === item.id}
                    removingUrl={removingPhotoUrl}
                    onPick={(file) => uploadRepuestoPhoto(item, file)}
                    onRemove={(url) => removeRepuestoPhoto(item, url)}
                  />
                </article>
              ))}
            </div>

            <div className="mt-5 border-t border-slate-200 pt-4">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h3 className="text-sm font-extrabold uppercase tracking-wide text-slate-500">Archivados</h3>
                <StatusPill>{repuestosArchivados.length}</StatusPill>
              </div>
              {repuestosArchivados.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500">
                  Este comercio no tiene repuestos archivados.
                </p>
              ) : (
                <div className="grid gap-3">
                  {repuestosArchivados.map((item) => (
                    <article key={item.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="font-extrabold text-slate-900">{item.nombre}</h4>
                            <StatusPill>Archivado</StatusPill>
                          </div>
                          <p className="mt-1 text-sm text-slate-600">
                            {[item.marca, item.modelo, item.anio].filter(Boolean).join(' · ') || 'Sin compatibilidad'}
                          </p>
                          {item.nota && <p className="mt-1 text-sm text-slate-500">{item.nota}</p>}
                        </div>
                        <div className="flex shrink-0 items-start gap-2">
                          <span className="rounded-lg bg-white px-3 py-2 text-sm font-extrabold text-slate-800">
                            {formatPrecio(item.precio)}
                          </span>
                          <details className="relative">
                            <summary className="cursor-pointer list-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-extrabold text-slate-700 hover:border-amber-300">
                              Opciones
                            </summary>
                            <div className="absolute right-0 top-full z-20 mt-1 w-52 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg">
                              <button
                                type="button"
                                onClick={() => restoreRepuesto(item)}
                                disabled={restoringRepuestoId === item.id}
                                className="w-full rounded-md px-3 py-2 text-left text-sm font-bold text-slate-700 transition hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {restoringRepuestoId === item.id ? 'Moviendo...' : 'Mover a pendientes'}
                              </button>
                            </div>
                          </details>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </section>

          {activePanel === 'ventas' && (
            <section className="order-3 rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <p className="text-xs font-extrabold uppercase text-amber-600">Lista visible en esta pagina</p>
                  <h2 className="text-xl font-extrabold">Ventas de repuestos</h2>
                </div>
                <div className="flex gap-2 sm:w-auto">
                  <input
                    value={draftItem}
                    onChange={(event) => setDraftItem(event.target.value.slice(0, 80))}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        addListItem()
                      }
                    }}
                    placeholder="Ej: Frenos, filtros, motor"
                    className="h-11 min-w-0 flex-1 rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-amber-400 sm:flex-none"
                  />
                  <PrimaryButton onClick={addListItem} className="shrink-0">Agregar</PrimaryButton>
                </div>
              </div>

              <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {form.lista_ventas_repuestos.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500 sm:col-span-2 lg:col-span-3">
                    Todavia no hay ventas para este dia.
                  </p>
                ) : form.lista_ventas_repuestos.map((item, index) => (
                  <div key={`${item}-${index}`} className={`rounded-lg border p-3 ${selectedVenta === item ? 'border-[#20263a] bg-slate-50' : 'border-slate-200'}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedVenta(item)
                        setActivePanel('repuestos')
                      }}
                      className="block w-full text-left text-sm font-extrabold text-slate-900"
                    >
                      {item}
                    </button>
                    <div className="mt-3 flex gap-2">
                      <SoftButton
                        onClick={() => {
                          setSelectedVenta(item)
                          setActivePanel('repuestos')
                        }}
                        className="min-h-9 flex-1 px-2 text-xs"
                      >
                        Ver repuestos
                      </SoftButton>
                      <button type="button" onClick={() => removeListItem(index)} className="rounded-lg px-3 text-xs font-extrabold text-red-600 hover:bg-red-50">
                        Borrar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {activePanel === 'repuestos' && (
            <section ref={salesInventoryRef} className="order-4 min-w-0 max-w-full scroll-mt-20 overflow-hidden rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-extrabold uppercase text-amber-600">Inventario por venta</p>
                  <h2 className="text-xl font-extrabold">
                    Crear Repuesto Pendiente · {form.nombre_comercio || 'Comercio seleccionado'} · {dayLabel}
                  </h2>
                </div>
                <div className="flex gap-2">
                  <SoftButton onClick={loadRepuestos} disabled={repuestosLoading} className="flex-1 sm:flex-none">
                    {repuestosLoading ? 'Cargando...' : 'Actualizar'}
                  </SoftButton>
                  <SoftButton
                    active={showSalesInventory}
                    onClick={() => setShowSalesInventory((current) => !current)}
                    className="flex-1 sm:flex-none"
                    aria-expanded={showSalesInventory}
                  >
                    {showSalesInventory ? 'Ocultar' : 'Mostrar'}
                  </SoftButton>
                </div>
              </div>

              {showSalesInventory && (
              <>
              <form ref={repuestoFormRef} onSubmit={createRepuesto} className="mt-4 grid min-w-0 max-w-full gap-3 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 p-3 scroll-mt-24">
                <div className="min-w-0 max-w-full">
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <p className="text-xs font-extrabold uppercase tracking-wide text-slate-500">
                      Marca
                    </p>
                    <div className="inline-flex shrink-0 rounded-lg border border-slate-200 bg-white p-1">
                      {['carro', 'moto'].map((type) => (
                        <button
                          key={type}
                          type="button"
                          onClick={() => setField('tipo_vehiculo', type)}
                          aria-pressed={form.tipo_vehiculo === type}
                          className={`h-8 rounded-md px-3 text-xs font-extrabold transition ${
                            form.tipo_vehiculo === type
                              ? 'bg-[#20263a] text-white'
                              : 'text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {type === 'carro' ? 'Carro' : 'Moto'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex w-full min-w-0 max-w-full gap-2 overflow-x-auto overscroll-x-contain pb-2 pr-2">
                    {marcaOptions.map((brand) => {
                      const active = repuestoForm.marca === brand.name
                      return (
                        <button
                          key={brand.name}
                          type="button"
                          onClick={() => setRepuestoForm((current) => ({ ...current, marca: brand.name }))}
                          title={brand.name}
                          aria-pressed={active}
                          className={`flex h-[86px] w-[88px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg border bg-white px-1 text-[10px] font-bold transition ${
                            active ? 'border-[#20263a] ring-2 ring-amber-300' : 'border-slate-200 hover:border-amber-300'
                          }`}
                        >
                          <span className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200">
                            {brand.icon ? (
                              <Image src={brand.icon} alt="" width={30} height={30} className="h-7 w-7 object-contain" />
                            ) : (
                              <span className="text-sm font-extrabold text-slate-500">{brand.name.slice(0, 2)}</span>
                            )}
                          </span>
                          <span className="w-full text-center leading-tight text-slate-600 line-clamp-2">{brand.name}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <input
                    value={repuestoForm.modelo}
                    onChange={(event) => setRepuestoForm((current) => ({ ...current, modelo: event.target.value.slice(0, 80) }))}
                    placeholder="Modelo"
                    className="h-11 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-amber-400"
                  />
                  <input
                    value={repuestoForm.anio}
                    onChange={(event) => setRepuestoForm((current) => ({ ...current, anio: event.target.value.slice(0, 20) }))}
                    placeholder="Año (opcional · ej. 2010, 2005-2012, todos)"
                    className="h-11 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-amber-400"
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
                  <input
                    value={repuestoForm.nombre}
                    onChange={(event) => setRepuestoForm((current) => ({ ...current, nombre: event.target.value.slice(0, 120) }))}
                    placeholder="Nombre del repuesto"
                    className="h-11 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-amber-400"
                  />
                  <input
                    value={repuestoForm.precio}
                    onChange={(event) => setRepuestoForm((current) => ({ ...current, precio: event.target.value.slice(0, 40) }))}
                    placeholder="Precio"
                    type="text"
                    inputMode="text"
                    className="h-11 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-amber-400"
                  />
                </div>
                <textarea
                  value={repuestoForm.nota}
                  onChange={(event) => setRepuestoForm((current) => ({ ...current, nota: event.target.value.slice(0, 500) }))}
                  placeholder="Referencia, estado, compatibilidad o garantia"
                  rows={2}
                  className="resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-amber-400"
                />
                <RepuestoFotosNuevo
                  photos={pendingRepuestoPhotos}
                  onPick={addPendingRepuestoPhoto}
                  onRemove={removePendingRepuestoPhoto}
                />
                <PrimaryButton type="submit" disabled={repuestoSaving || !repuestoFormReady} className="w-full sm:w-auto">
                  {repuestoSaving ? 'Guardando...' : 'Crear repuesto pendiente'}
                </PrimaryButton>
                {!repuestoSaving && repuestoFormMissing.length > 0 && (
                  <p className="text-xs font-semibold text-amber-700">
                    Falta: {repuestoFormMissing.join(', ')}.
                  </p>
                )}
              </form>

              <div className="mt-4 grid gap-3">
                {repuestosVisibles.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500">
                    No hay repuestos creados para esta venta.
                  </p>
                ) : repuestosVisibles.map((item) => (
                  <article key={item.id} className="rounded-lg border border-slate-200 p-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-extrabold text-slate-900">{item.nombre}</h3>
                          <StatusPill tone={item.catalogo_oculto ? 'warn' : item.aprobado ? 'good' : 'warn'}>
                            {item.catalogo_oculto ? 'Oculto' : item.aprobado ? 'Publicado' : 'Pendiente'}
                          </StatusPill>
                          {isAppPending(item) && <StatusPill>App móvil</StatusPill>}
                          {isAppPending(item) && item.app_association_status === 'sin_comercio' && (
                            <StatusPill tone="warn">Sin comercio vinculado</StatusPill>
                          )}
                          {isBotPending(item) && <StatusPill>Bot WhatsApp</StatusPill>}
                        </div>
                        <p className="mt-1 text-sm text-slate-600">
                          {[item.marca, item.modelo, item.anio].filter(Boolean).join(' · ') || 'Sin compatibilidad'}
                        </p>
                        {item.nota && <p className="mt-1 text-sm text-slate-500">{item.nota}</p>}
                      </div>
                      <div className="flex items-center gap-2 sm:shrink-0">
                        <span className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-extrabold text-slate-800">
                          {formatPrecio(item.precio)}
                        </span>
                        {item.aprobado ? (
                          <div className="flex flex-1 gap-2 sm:flex-none">
                            <SoftButton onClick={() => startEditingRepuesto(item)} className="flex-1 sm:flex-none">
                              Editar
                            </SoftButton>
                            <DangerButton
                              onClick={() => toggleCatalogVisibility(item)}
                              disabled={visibilityRepuestoId === item.id}
                              className="flex-1 sm:flex-none"
                            >
                              {visibilityRepuestoId === item.id
                                ? 'Guardando...'
                                : item.catalogo_oculto ? 'Mostrar' : 'Ocultar'}
                            </DangerButton>
                          </div>
                        ) : (
                          <PrimaryButton onClick={() => approveRepuesto(item)} className="flex-1 sm:flex-none">
                            Aprobar publicacion
                          </PrimaryButton>
                        )}
                      </div>
                    </div>

                    <RepuestoFotos
                      fotos={item.fotos || []}
                      uploading={uploadingPhotoId === item.id}
                      onPick={(file) => uploadRepuestoPhoto(item, file)}
                    />
                  </article>
                ))}
              </div>
              </>
              )}
            </section>
          )}
        </div>
      </main>

      {/* Accesos rapidos: solo movil/tablet, esquina inferior izquierda. */}
      <div className={`fixed left-4 z-40 lg:hidden ${cookiePillVisible ? 'bottom-14' : 'bottom-4'}`}>
        {quickMenuOpen && (
          <button
            type="button"
            aria-label="Cerrar accesos rapidos"
            onClick={() => setQuickMenuOpen(false)}
            className="fixed inset-0 -z-10 bg-slate-950/40 backdrop-blur-[1px]"
          />
        )}

        {quickMenuOpen && (
          <div
            id="quick-access-menu"
            className="mb-3 w-[min(17rem,calc(100vw-2rem))] max-h-[65vh] overflow-y-auto overscroll-contain rounded-2xl border border-white/10 bg-[#20263a] p-2 shadow-2xl"
          >
            <p className="px-3 pb-1 pt-2 text-[11px] font-extrabold uppercase tracking-wide text-amber-300">
              Accesos rapidos
            </p>
            <div className="grid gap-0.5">
              <QuickAction
                icon="tienda"
                label="Lista de comercios"
                badge={namedCommerces.length}
                onClick={quickGoComercios}
              />
              <QuickAction
                icon="ficha"
                label="Datos del comercio"
                onClick={() => scrollToRef(commerceInfoRef)}
              />
              <QuickAction
                icon="aprobar"
                label="Repuestos por aprobar"
                badge={repuestosPendientes.length}
                tone={repuestosPendientes.length ? 'warn' : 'neutral'}
                onClick={() => scrollToRef(pendingSectionRef)}
              />
              <QuickAction
                icon="catalogo"
                label="Repuestos publicados"
                badge={repuestosPublicados.length}
                tone={repuestosPublicados.length ? 'good' : 'neutral'}
                onClick={() => scrollToRef(publishedRepuestosRef)}
              />
              <QuickAction
                icon="lista"
                label="Repuestos (todos)"
                onClick={quickGoAllRepuestos}
              />
              <QuickAction
                icon="mas"
                label="Crear repuesto pendiente"
                onClick={quickGoInventario}
              />
              <QuickAction
                icon="grafico"
                label="Estadisticas"
                onClick={quickGoEstadisticas}
              />
              <QuickAction
                icon="arriba"
                label="Ir al inicio"
                onClick={() => {
                  setQuickMenuOpen(false)
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
              />
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => setQuickMenuOpen((prev) => !prev)}
          aria-expanded={quickMenuOpen}
          aria-controls="quick-access-menu"
          aria-label={quickMenuOpen ? 'Ocultar accesos rapidos' : 'Mostrar accesos rapidos'}
          className="relative inline-flex h-14 w-14 items-center justify-center rounded-full bg-[#20263a] text-white shadow-xl ring-1 ring-white/10 transition active:scale-95"
        >
          <QuickIcon name={quickMenuOpen ? 'cerrar' : 'menu'} />
          {!quickMenuOpen && pendingApprovalCount > 0 && (
            <span className="absolute -right-1 -top-1 inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-amber-400 px-1.5 text-[11px] font-extrabold text-[#20263a]">
              {pendingApprovalCount}
            </span>
          )}
        </button>
      </div>

      {mapOpen && (
        <MapPicker
          initialLat={form.comercio_lat}
          initialLng={form.comercio_lng}
          onClose={() => setMapOpen(false)}
          onConfirm={(coords) => {
            setForm((current) => ({ ...current, comercio_lat: coords.lat, comercio_lng: coords.lng }))
            setMapOpen(false)
          }}
        />
      )}
    </div>
  )
}

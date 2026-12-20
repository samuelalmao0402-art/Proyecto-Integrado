import React, { useEffect, useState } from 'react';
import api from '../services/api';
import InputFecha from './InputFecha';

// Largo máximo del RUT / ID emisor: RUT Chile 12345678-K (10), RUC Perú 20123456789 (11),
// NIT Colombia 900123456-8 (11) o con cédula de 10 dígitos 1234567890-1 (12).
const MAX_RUT_LARGO = 12;
// Monto: el modelo admite 38 enteros + 2 decimales, pero con el multiplicador por defecto
// (0.00000000004) el factor supera 1 sobre 25.000.000.000. 14 caracteres = "25000000000.00".
const MAX_MONTO_LARGO = 14;

export interface CalificacionDetalleItem {
  id_calificacion: number;
  rut_emisor: string;
  razon_social: string;
  mercado: string;
  periodo_anual: string;
  monto_declarado: number | string;
  factor_calculado: number | string;
  fuente?: string;
  folio_certificado?: string | null;
  archivo_carga_masiva?: string | null;
  informacion_verificada?: boolean;
  detalles_calificacion?: string | null;
  fecha_registro?: string | null;
}

interface CalificacionesDetalleProps {
  refreshTrigger?: number;
  onCambioRegistro?: () => void;
}

const ANIO_ACTUAL = new Date().getFullYear();
const ANIO_MINIMO = 2010;
const ANIOS_DISPONIBLES = Array.from(
  { length: ANIO_ACTUAL - ANIO_MINIMO + 1 },
  (_, i) => ANIO_ACTUAL - i
);

const FOLIO_DEFECTO = 'SIN-FOLIO';
const MAX_FOLIO_LARGO = 50;
const MULTIPLICADOR_DEFECTO = 0.00000000004;
const REGEX_RUT = /^(?=[0-9\-kK]{7,15}$)[0-9\-]+-?[kK]?$/;
const REGEX_RAZON_SOCIAL = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9\s.,&\-()]{3,150}$/;
const REGEX_FECHA_YYYY_MM_DD = /^\d{4}-\d{2}-\d{2}$/;
const FILAS_POR_PAGINA_DEFECTO = 10;

const PALABRAS_ELIMINADAS = new Set([
  'historico sii',
  'histórico sii',
  'historico',
  'histórico',
  'eliminadas',
]);

const ESTILOS_FUENTE = {
  xlsx: 'bg-success-subtle text-success border border-success-subtle',
  csv: 'bg-info-subtle text-info-emphasis border border-info-subtle',
  dj: 'bg-warning-subtle text-warning-emphasis border border-warning-subtle',
  default: 'bg-danger-subtle text-danger border border-danger-subtle',
} as const;

function esRegistroCargaMasiva(item?: CalificacionDetalleItem | null): boolean {
  if (!item) return false;
  if (Boolean(item.archivo_carga_masiva?.trim())) return true;
  const f = (item.fuente || '').trim().toLowerCase();
  return f.includes('csv') || f.includes('xlsx') || f.includes('masiva');
}

function esRutValido(rut: string): boolean {
  return REGEX_RUT.test(rut.trim());
}

function esRazonSocialValida(razon: string): boolean {
  return REGEX_RAZON_SOCIAL.test(razon.trim());
}

function esFechaValidaYYYYMMDD(fechaStr: string): boolean {
  if (!REGEX_FECHA_YYYY_MM_DD.test(fechaStr)) return false;
  const [y, m, d] = fechaStr.split('-').map(Number);
  if (y < ANIO_MINIMO || y > ANIO_ACTUAL) return false;
  const fecha = new Date(Date.UTC(y, m - 1, d));
  return (
    fecha.getUTCFullYear() === y &&
    fecha.getUTCMonth() === m - 1 &&
    fecha.getUTCDate() === d
  );
}

function normalizarFechaAISO(rawFecha: string): string {
  const limpio = rawFecha.trim();
  if (!limpio) return '';
  if (esFechaValidaYYYYMMDD(limpio)) return limpio;
  const matchDDMMYYYY = limpio.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (matchDDMMYYYY) {
    const iso = `${matchDDMMYYYY[3]}-${matchDDMMYYYY[2]}-${matchDDMMYYYY[1]}`;
    return esFechaValidaYYYYMMDD(iso) ? iso : '';
  }
  return '';
}

function parsearDetallesCalificacion(raw?: string | null): {
  tipoSociedad: string;
  fechaPago: string;
  observaciones: string;
} {
  let tipoSociedad = '';
  let fechaPago = '';
  const observacionesPartes: string[] = [];

  if (!raw || !raw.trim()) {
    return { tipoSociedad, fechaPago, observaciones: '' };
  }

  const segmentos = raw.split('|').map((s) => s.trim()).filter(Boolean);
  for (const seg of segmentos) {
    const lower = seg.toLowerCase();
    if (lower.startsWith('tipo sociedad:')) {
      const val = seg.split(':').slice(1).join(':').trim().toUpperCase();
      if (val === 'A' || val === 'C') {
        tipoSociedad = val;
      } else if (val) {
        observacionesPartes.push(seg);
      }
    } else if (lower.startsWith('fecha pago:')) {
      const val = seg.split(':').slice(1).join(':').trim();
      const iso = normalizarFechaAISO(val);
      if (iso) {
        fechaPago = iso;
      } else if (val) {
        observacionesPartes.push(seg);
      }
    } else if (lower.startsWith('observaciones:')) {
      // Quita el prefijo (aunque venga repetido en datos antiguos): construirTextoDetalles lo vuelve a poner al guardar.
      const obsVal = seg.replace(/^(\s*observaciones\s*:\s*)+/i, '').trim();
      if (obsVal) observacionesPartes.push(obsVal);
    } else {
      observacionesPartes.push(seg);
    }
  }

  return {
    tipoSociedad,
    fechaPago,
    observaciones: observacionesPartes.join(' | '),
  };
}

function construirTextoDetalles(
  tipoSociedad: string,
  fechaPago: string,
  observaciones: string
): string {
  const partes: string[] = [];
  if (tipoSociedad) partes.push(`Tipo sociedad: ${tipoSociedad}`);
  if (fechaPago) partes.push(`Fecha pago: ${fechaPago}`);
  if (observaciones) partes.push(`Observaciones: ${observaciones}`);
  return partes.join(' | ');
}

function esFuenteDJ(fuente: string): boolean {
  const f = fuente.trim().toLowerCase();
  return (
    f === 'declaración jurada' ||
    f === 'declaracion jurada' ||
    f.includes('1948') ||
    f === 'dj'
  );
}

function obtenerClaseBadgeFuente(fuente: string): string {
  const f = fuente.toLowerCase();
  if (f.includes('xlsx')) return ESTILOS_FUENTE.xlsx;
  if (f.includes('csv')) return ESTILOS_FUENTE.csv;
  if (esFuenteDJ(fuente)) return ESTILOS_FUENTE.dj;
  return ESTILOS_FUENTE.default;
}

function formatearEtiquetaFuente(fuente: string): string {
  const limpia = fuente.trim();
  if (esFuenteDJ(limpia)) return 'DJ 1948';
  return limpia || 'Certificado PDF';
}

function normalizarPeriodoYYYYMMDD(valor: string): string {
  const limpio = valor.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(limpio)) return limpio;
  if (/^\d{8}$/.test(limpio)) {
    return `${limpio.slice(0, 4)}-${limpio.slice(4, 6)}-${limpio.slice(6, 8)}`;
  }
  if (/^\d{6}$/.test(limpio)) {
    return `${limpio.slice(0, 4)}-${limpio.slice(4, 6)}-01`;
  }
  if (/^\d{4}$/.test(limpio)) {
    return `${limpio}-01-01`;
  }
  return limpio;
}

function formatearPeriodoTabla(valor: string): string {
  if (!valor) return '';
  const limpio = String(valor).trim();
  if (/^\d{8}$/.test(limpio)) {
    return `${limpio.slice(0, 4)}-${limpio.slice(4, 6)}-${limpio.slice(6, 8)}`;
  }
  if (/^\d{6}$/.test(limpio)) {
    return `${limpio.slice(0, 4)}-${limpio.slice(4, 6)}`;
  }
  return limpio;
}

function formatearFechaRegistroCalificacion(valor?: string | null): string {
  if (!valor || !String(valor).trim()) return 'No registrada';
  const str = String(valor).trim();
  const fecha = new Date(str);
  if (!Number.isNaN(fecha.getTime())) {
    return fecha.toLocaleString('es-CL', {
      dateStyle: 'short',
      timeStyle: 'short',
    });
  }
  return str;
}

function calcularFactorVistaPrevia(montoRaw: string, sumaMontosRaw = ''): string {
  const monto = Number(String(montoRaw).replace(',', '.'));
  if (!montoRaw.trim() || Number.isNaN(monto) || monto <= 0) {
    return '0.00000000';
  }

  const sumaMontos = Number(String(sumaMontosRaw).replace(',', '.'));
  let factor = 0;

  if (sumaMontosRaw.trim() !== '' && !Number.isNaN(sumaMontos) && sumaMontos > 0) {
    factor = monto / sumaMontos;
  } else {
    factor = monto * MULTIPLICADOR_DEFECTO;
  }

  if (factor > 1) {
    return '1.00000000';
  }

  return factor.toFixed(8);
}

function formatearMoneda(monto: number | string): string {
  const num = Number(monto);
  if (Number.isNaN(num)) return String(monto);
  return `$${num.toLocaleString('es-CL')}`;
}

function formatearFactor(factor: number | string): string {
  const num = Number(factor);
  if (Number.isNaN(num)) return String(factor);
  return num.toFixed(8);
}

function extraerErrorApi(error: any, fallback: string): string {
  const data = error?.response?.data;
  return data?.error || data?.Error || data?.detail || fallback;
}

export const CalificacionesDetalle: React.FC<CalificacionesDetalleProps> = ({
  refreshTrigger = 0,
  onCambioRegistro,
}) => {
  const [resultados, setResultados] = useState<CalificacionDetalleItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  // Oculta la alerta automáticamente (error: 8 s).
  useEffect(() => {
    if (!errorMsg) return;
    const timer = window.setTimeout(() => setErrorMsg(''), 8000);
    return () => window.clearTimeout(timer);
  }, [errorMsg]);
  // Oculta la alerta automáticamente (éxito: 5 s).
  useEffect(() => {
    if (!successMsg) return;
    const timer = window.setTimeout(() => setSuccessMsg(''), 5000);
    return () => window.clearTimeout(timer);
  }, [successMsg]);

  // Paginación en cliente
  const [paginaActual, setPaginaActual] = useState(1);
  const [filasPorPagina, setFilasPorPagina] = useState(FILAS_POR_PAGINA_DEFECTO);

  // Filtros desplegables y buscador
  const [buscador, setBuscador] = useState('');
  const [mercadoFiltro, setMercadoFiltro] = useState('todos');
  const [anioFiltro, setAnioFiltro] = useState('todos');

  // Modal de detalle adicional
  const [itemModalDetalle, setItemModalDetalle] =
    useState<CalificacionDetalleItem | null>(null);

  // Edición de calificación
  const [editando, setEditando] = useState<CalificacionDetalleItem | null>(null);
  const [rutEdit, setRutEdit] = useState('');
  const [razonEdit, setRazonEdit] = useState('');
  const [mercadoEdit, setMercadoEdit] = useState('');
  const [periodoEdit, setPeriodoEdit] = useState('');
  const [folioEdit, setFolioEdit] = useState(FOLIO_DEFECTO);
  const [montoEdit, setMontoEdit] = useState('');
  const [factorEdit, setFactorEdit] = useState('');
  const [tipoSociedadEdit, setTipoSociedadEdit] = useState('');
  const [fechaPagoEdit, setFechaPagoEdit] = useState('');
  const [observacionesEdit, setObservacionesEdit] = useState('');
  const [guardandoEdicion, setGuardandoEdicion] = useState(false);

  // Baja lógica sin window.confirm
  const [confirmandoDeleteId, setConfirmandoDeleteId] = useState<number | null>(null);
  const [eliminandoId, setEliminandoId] = useState<number | null>(null);
  const [eliminadoExitosoId, setEliminadoExitosoId] = useState<number | null>(null);

  // HU-05: descarga en CSV de las calificaciones con los filtros activos (incluye Histórico SII)
  const [exportando, setExportando] = useState(false);
  const handleExportarCSV = async () => {
    setExportando(true);
    setErrorMsg('');
    try {
      const params: Record<string, string> = {};
      const qBuscador = buscador.trim();
      if (qBuscador) {
        params.buscador = qBuscador;
        if (PALABRAS_ELIMINADAS.has(qBuscador.toLowerCase())) params.estado = 'historico_sii';
      }
      if (mercadoFiltro !== 'todos') params.mercado = mercadoFiltro;
      if (anioFiltro !== 'todos') params.periodo_anual = anioFiltro;

      const res = await api.get('/calificaciones/exportar_csv/', { params, responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data], { type: 'text/csv;charset=utf-8;' }));
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = `Calificaciones_NUAM_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setErrorMsg('No se pudo descargar el CSV de calificaciones.');
    } finally {
      setExportando(false);
    }
  };

  const ejecutarBusqueda = async (
    overrides?: {
      buscador?: string;
      mercado?: string;
      anio?: string;
    },
    resetPagina = true
  ) => {
    setLoading(true);
    setErrorMsg('');

    const qBuscador = (overrides?.buscador ?? buscador).trim();
    const qMercado = overrides?.mercado ?? mercadoFiltro;
    const qAnio = overrides?.anio ?? anioFiltro;

    try {
      const params: Record<string, string> = {};
      if (qBuscador) {
        params.buscador = qBuscador;
        if (PALABRAS_ELIMINADAS.has(qBuscador.toLowerCase())) {
          params.estado = 'historico_sii';
        }
      }
      if (qMercado !== 'todos') params.mercado = qMercado;
      if (qAnio !== 'todos') params.periodo_anual = qAnio;

      const res = await api.get<CalificacionDetalleItem[]>(
        '/calificaciones/buscar/',
        { params }
      );
      const lista = Array.isArray(res.data) ? res.data : [];
      setResultados(lista);

      setItemModalDetalle((prev) => {
        if (!prev) return null;
        return lista.find((item) => item.id_calificacion === prev.id_calificacion) || null;
      });

      setEditando((prev) => {
        if (!prev) return null;
        const actualizado = lista.find(
          (item) => item.id_calificacion === prev.id_calificacion
        );
        return actualizado && actualizado.informacion_verificada !== false
          ? actualizado
          : null;
      });

      if (resetPagina) {
        setPaginaActual(1);
      } else {
        const maxPag = Math.max(1, Math.ceil(lista.length / filasPorPagina));
        setPaginaActual((prev) => Math.min(prev, maxPag));
      }
    } catch (error: any) {
      setErrorMsg(
        extraerErrorApi(error, 'No se pudo ejecutar la consulta de calificaciones.')
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    ejecutarBusqueda(undefined, false);
  }, [refreshTrigger]);

  useEffect(() => {
    if (!editando) return;
    setFactorEdit(calcularFactorVistaPrevia(montoEdit));
  }, [montoEdit, editando]);

  useEffect(() => {
    if (!successMsg) return;
    const timer = setTimeout(() => {
      setSuccessMsg('');
    }, 2500);
    return () => clearTimeout(timer);
  }, [successMsg]);

  useEffect(() => {
    if (eliminadoExitosoId === null) return;
    const timer = setTimeout(() => {
      setEliminadoExitosoId(null);
    }, 2500);
    return () => clearTimeout(timer);
  }, [eliminadoExitosoId]);

  useEffect(() => {
    if (!itemModalDetalle) return;

    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;

    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setItemModalDetalle(null);
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [itemModalDetalle]);

  const totalRegistros = resultados.length;
  const totalPaginas = Math.max(1, Math.ceil(totalRegistros / filasPorPagina));
  const paginaSegura = Math.min(paginaActual, totalPaginas);
  const indiceInicio = (paginaSegura - 1) * filasPorPagina;
  const indiceFin = Math.min(indiceInicio + filasPorPagina, totalRegistros);
  const filasVisibles = resultados.slice(indiceInicio, indiceFin);

  const esCargaMasivaEdicion = esRegistroCargaMasiva(editando);

  const handleBuscar = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSuccessMsg('');
    setConfirmandoDeleteId(null);
    await ejecutarBusqueda(undefined, true);
  };

  const handleLimpiar = async () => {
    setBuscador('');
    setMercadoFiltro('todos');
    setAnioFiltro('todos');
    setEditando(null);
    setItemModalDetalle(null);
    setConfirmandoDeleteId(null);
    setEliminadoExitosoId(null);
    setErrorMsg('');
    setSuccessMsg('');
    await ejecutarBusqueda({ buscador: '', mercado: 'todos', anio: 'todos' }, true);
  };

  const iniciarEdicion = (item: CalificacionDetalleItem) => {
    if (item.informacion_verificada === false) {
      setErrorMsg(
        'La calificación se encuentra en Histórico SII y no se permite editar.'
      );
      return;
    }
    const esMasiva = esRegistroCargaMasiva(item);
    setEditando(item);
    setConfirmandoDeleteId(null);
    setRutEdit(item.rut_emisor || '');
    setRazonEdit(item.razon_social || '');
    setMercadoEdit(item.mercado || '');
    setPeriodoEdit(normalizarFechaAISO(item.periodo_anual || ''));
    setFolioEdit(esMasiva ? '' : item.folio_certificado?.trim() || FOLIO_DEFECTO);
    const montoInicial = String(item.monto_declarado ?? '');
    setMontoEdit(montoInicial);
    setFactorEdit(
      montoInicial.trim() !== ''
        ? calcularFactorVistaPrevia(montoInicial)
        : String(item.factor_calculado ?? '0.00000000')
    );

    const parsed = parsearDetallesCalificacion(item.detalles_calificacion);
    setTipoSociedadEdit(parsed.tipoSociedad);
    setFechaPagoEdit(parsed.fechaPago);
    setObservacionesEdit(parsed.observaciones);

    setErrorMsg('');
    setSuccessMsg('');
    // El formulario de edición está sobre la tabla: si la fila está abajo, se lleva la vista hasta él.
    window.setTimeout(() => {
      document.getElementById('panel-edicion')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 0);
  };

  const ejecutarActualizacion = async (modo: 'parcial' | 'completa') => {
    if (!editando) return;
    setErrorMsg('');
    setSuccessMsg('');

    const esMasiva = esRegistroCargaMasiva(editando);
    const rutLimpio = rutEdit.trim();
    const razonLimpia = razonEdit.trim();
    const mercadoLimpio = mercadoEdit.trim();
    const folioLimpio = esMasiva ? '' : folioEdit.trim();
    const montoLimpio = montoEdit.trim().replace(',', '.');
    const periodoNormalizado = periodoEdit.trim()
      ? normalizarPeriodoYYYYMMDD(periodoEdit)
      : undefined;

    const tipoSociedadLimpio = tipoSociedadEdit.trim().toUpperCase();
    const fechaPagoLimpia = fechaPagoEdit.trim();
    const observacionesLimpias = observacionesEdit.trim();

    const detallesPrevios = parsearDetallesCalificacion(editando.detalles_calificacion);
    const detallesEditados =
      tipoSociedadLimpio !== detallesPrevios.tipoSociedad ||
      fechaPagoLimpia !== detallesPrevios.fechaPago ||
      observacionesLimpias !== detallesPrevios.observaciones;

    if (!esMasiva && folioLimpio.length > MAX_FOLIO_LARGO) {
      setErrorMsg('El folio del certificado no puede superar los 50 caracteres.');
      return;
    }

    if (tipoSociedadLimpio && tipoSociedadLimpio !== 'A' && tipoSociedadLimpio !== 'C') {
      setErrorMsg('El tipo de sociedad debe ser A o C.');
      return;
    }

    if (modo === 'completa') {
      if (
        !rutLimpio ||
        !razonLimpia ||
        !mercadoLimpio ||
        !periodoNormalizado ||
        !montoLimpio
      ) {
        setErrorMsg(
          'RUT, Razón Social, Mercado, Período y Monto son obligatorios para guardar la calificación.'
        );
        return;
      }
      if (!esRutValido(rutLimpio)) {
        setErrorMsg('RUT o ID de emisor inválido.');
        return;
      }
      if (!esRazonSocialValida(razonLimpia)) {
        setErrorMsg(
          'La razón social contiene caracteres no permitidos, es muy corta o supera los 150 caracteres.'
        );
        return;
      }
      if (!esFechaValidaYYYYMMDD(periodoNormalizado)) {
        setErrorMsg(
          `El período debe tener formato YYYY-MM-DD y un año entre ${ANIO_MINIMO} y ${ANIO_ACTUAL}.`
        );
        return;
      }
      if (!fechaPagoLimpia) {
        setErrorMsg(
          `La fecha de pago es obligatoria y debe tener formato YYYY-MM-DD (${ANIO_MINIMO} a ${ANIO_ACTUAL}).`
        );
        return;
      }
      if (!esFechaValidaYYYYMMDD(fechaPagoLimpia)) {
        setErrorMsg(
          `La fecha de pago debe tener formato YYYY-MM-DD y un año entre ${ANIO_MINIMO} y ${ANIO_ACTUAL}.`
        );
        return;
      }
    } else {
      if (rutLimpio && !esRutValido(rutLimpio)) {
        setErrorMsg('RUT o ID de emisor inválido.');
        return;
      }
      if (razonLimpia && !esRazonSocialValida(razonLimpia)) {
        setErrorMsg(
          'La razón social contiene caracteres no permitidos, es muy corta o supera los 150 caracteres.'
        );
        return;
      }
      if (periodoNormalizado && !esFechaValidaYYYYMMDD(periodoNormalizado)) {
        setErrorMsg(
          `El período debe tener formato YYYY-MM-DD y un año entre ${ANIO_MINIMO} y ${ANIO_ACTUAL}.`
        );
        return;
      }
      if (detallesEditados && fechaPagoLimpia && !esFechaValidaYYYYMMDD(fechaPagoLimpia)) {
        setErrorMsg(
          `La fecha de pago debe tener formato YYYY-MM-DD y un año entre ${ANIO_MINIMO} y ${ANIO_ACTUAL}.`
        );
        return;
      }
    }

    const detallesTexto = construirTextoDetalles(
      tipoSociedadLimpio,
      fechaPagoLimpia,
      observacionesLimpias
    );
    const folioFinal = folioLimpio || FOLIO_DEFECTO;

    setGuardandoEdicion(true);

    try {
      const tipoActual = editando.fuente || 'Certificado PDF';
      const payload: Record<string, string> =
        modo === 'parcial'
          ? {
              ...(rutLimpio ? { rut_emisor: rutLimpio } : {}),
              ...(razonLimpia ? { razon_social: razonLimpia } : {}),
              ...(mercadoLimpio ? { mercado: mercadoLimpio } : {}),
              ...(periodoNormalizado ? { periodo_anual: periodoNormalizado } : {}),
              ...(montoLimpio !== '' ? { monto_declarado: montoLimpio } : {}),
              ...(!esMasiva ? { folio_certificado: folioFinal } : {}),
              ...(detallesEditados ? { detalles_calificacion: detallesTexto } : {}),
            }
          : {
              rut_emisor: rutLimpio,
              razon_social: razonLimpia,
              mercado: mercadoLimpio,
              periodo_anual: periodoNormalizado || '',
              monto_declarado: montoLimpio,
              tipo_calificacion: tipoActual,
              ...(!esMasiva ? { folio_certificado: folioFinal } : {}),
              ...(tipoSociedadLimpio ? { tipo_sociedad: tipoSociedadLimpio } : {}),
              ...(fechaPagoLimpia ? { fecha_pago: fechaPagoLimpia } : {}),
              ...(observacionesLimpias ? { observaciones: observacionesLimpias } : {}),
              detalles_calificacion: detallesTexto,
            };

      const res =
        modo === 'parcial'
          ? await api.patch(`/calificaciones/${editando.id_calificacion}/`, payload)
          : await api.put(`/calificaciones/${editando.id_calificacion}/`, payload);

      setSuccessMsg(
        res.data?.mensaje ||
          (modo === 'parcial'
            ? 'Cambios actualizados correctamente.'
            : 'Calificación actualizada correctamente.')
      );
      setEditando(null);
      window.dispatchEvent(new Event('auditoria:actualizar'));
      await ejecutarBusqueda(undefined, false);
      if (onCambioRegistro) onCambioRegistro();
    } catch (error: any) {
      setErrorMsg(
        extraerErrorApi(error, 'No se pudo actualizar la calificación.')
      );
    } finally {
      setGuardandoEdicion(false);
    }
  };

  const handleSubmitEdicion = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    await ejecutarActualizacion('completa');
  };

  const ejecutarSoftDelete = async (item: CalificacionDetalleItem) => {
    setConfirmandoDeleteId(null);
    setEliminandoId(item.id_calificacion);
    setErrorMsg('');
    setSuccessMsg('');

    try {
      const res = await api.delete(`/calificaciones/${item.id_calificacion}/`);
      setEliminadoExitosoId(item.id_calificacion);
      setSuccessMsg(
        res.data?.mensaje ||
          `Calificación #CAL-${item.id_calificacion} dada de baja lógicamente con éxito (se preserva en bitácora SII).`
      );
      window.dispatchEvent(new Event('auditoria:actualizar'));
      await ejecutarBusqueda(undefined, false);
      if (onCambioRegistro) onCambioRegistro();
    } catch (error: any) {
      setErrorMsg(
        extraerErrorApi(error, 'No se pudo realizar la eliminación.')
      );
    } finally {
      setEliminandoId(null);
    }
  };

  const detalleModalParseado = itemModalDetalle
    ? parsearDetallesCalificacion(itemModalDetalle.detalles_calificacion)
    : null;

  return (
    <div
      className="card border-0 shadow-sm rounded-3 bg-white h-100"
      style={{ borderTop: '3px solid #071d36' }}
    >
      <div className="card-body p-4">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div className="d-flex align-items-center gap-2">
            <span
              className="d-inline-flex align-items-center justify-content-center rounded-2"
              style={{
                width: '28px',
                height: '28px',
                backgroundColor: '#eff6ff',
                color: '#071d36',
              }}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <rect x="3" y="4" width="18" height="18" rx="2" />
                <line x1="3" y1="10" x2="21" y2="10" />
                <line x1="9" y1="10" x2="9" y2="22" />
                <line x1="15" y1="10" x2="15" y2="22" />
              </svg>
            </span>
            <h6 className="fw-bold text-dark mb-0">
              Mantenedor e Historial de Calificaciones Tributarias
            </h6>
          </div>

          <span className="badge bg-light text-secondary border fw-normal d-inline-flex align-items-center gap-1 py-1 px-2">
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="12" cy="12" r="9" />
              <polyline points="12 7 12 12 15 15" />
            </svg>
            <span>Persistencia Histórica Anual</span>
          </span>
        </div>

        {errorMsg && (
          <div className="alert alert-danger py-2 px-3 small mb-3">
            {errorMsg}
          </div>
        )}
        {successMsg && (
          <div className="alert alert-success py-2 px-3 small mb-3">
            {successMsg}
          </div>
        )}

        <form onSubmit={handleBuscar} className="row g-2 mb-3">
          <div className="col-md-4">
            <div className="input-group input-group-sm">
              <span className="input-group-text bg-white text-muted">
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
              </span>
              <input
                type="text"
                className="form-control border-start-0"
                placeholder="Buscar por Emisor, RUT o Histórico SII..."
                value={buscador}
                onChange={(e) => setBuscador(e.target.value)}
              />
            </div>
          </div>

          <div className="col-md-3">
            <select
              aria-label="Filtrar por mercado"
              className="form-select form-select-sm"
              value={mercadoFiltro}
              onChange={(e) => {
                const nuevoMercado = e.target.value;
                setSuccessMsg('');
                setMercadoFiltro(nuevoMercado);
                ejecutarBusqueda({ mercado: nuevoMercado }, true);
              }}
            >
              <option value="todos">Todos los Mercados</option>
              <option value="Chile (BCS)">Chile (BCS)</option>
              <option value="Perú (BVL)">Perú (BVL)</option>
              <option value="Colombia (BVC)">Colombia (BVC)</option>
            </select>
          </div>

          <div className="col-md-3">
            <select
              aria-label="Filtrar por año tributario"
              className="form-select form-select-sm"
              value={anioFiltro}
              onChange={(e) => {
                const nuevoAnio = e.target.value;
                setSuccessMsg('');
                setAnioFiltro(nuevoAnio);
                ejecutarBusqueda({ anio: nuevoAnio }, true);
              }}
            >
              <option value="todos">Todos los Períodos</option>
              {ANIOS_DISPONIBLES.map((anio) => (
                <option key={anio} value={String(anio)}>
                  Año Tributario {anio}
                </option>
              ))}
            </select>
          </div>

          <div className="col-md-2 d-flex gap-1">
            <button
              type="submit"
              className="btn btn-sm fw-semibold text-white px-2"
              style={{ backgroundColor: '#f97316', borderColor: '#f97316' }}
              title="Buscar"
            >
              Buscar
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary bg-white text-dark w-100 d-inline-flex align-items-center justify-content-center gap-1"
              onClick={handleLimpiar}
              title="Limpiar filtros"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path d="M3 3v5h5" />
              </svg>
              <span>Limpiar</span>
            </button>
          </div>
          <div className="col-12 d-flex justify-content-end">
            <button
              type="button"
              className="btn btn-sm btn-outline-dark"
              onClick={handleExportarCSV}
              disabled={exportando}
              title="Descargar las calificaciones filtradas en CSV"
            >
              {exportando ? 'Generando CSV...' : 'Descargar CSV'}
            </button>
          </div>
        </form>

        {editando && (
          <form
            id="panel-edicion"
            onSubmit={handleSubmitEdicion}
            className="border rounded-3 p-3 mb-3"
            style={{
              backgroundColor: '#f8fafc',
              borderColor: '#071d36',
            }}
          >
            <div className="fw-semibold small mb-2 text-dark">
              Editando Calificación #CAL-{editando.id_calificacion}
            </div>
            <div className="row g-2">
              <div className="col-md-4">
                <input
                  type="text"
                  className="form-control form-control-sm"
                  value={rutEdit}
                  maxLength={MAX_RUT_LARGO}
                  onChange={(e) => setRutEdit(e.target.value.replace(/[^0-9kK-]/g, ''))}
                  placeholder="RUT Emisor (sin puntos)"
                />
              </div>
              <div className="col-md-5">
                <input
                  type="text"
                  maxLength={150}
                  className="form-control form-control-sm"
                  value={razonEdit}
                  onChange={(e) => setRazonEdit(e.target.value)}
                  placeholder="Razón Social"
                />
              </div>
              <div className="col-md-3">
                <select
                  aria-label="Editar mercado"
                  className="form-select form-select-sm"
                  value={mercadoEdit}
                  onChange={(e) => setMercadoEdit(e.target.value)}
                >
                  <option value="Chile (BCS)">Chile (BCS)</option>
                  <option value="Perú (BVL)">Perú (BVL)</option>
                  <option value="Colombia (BVC)">Colombia (BVC)</option>
                </select>
              </div>
              <div className="col-md-4">
                <InputFecha
                  ariaLabel="Editar período (YYYY-MM-DD)"
                  minYear={ANIO_MINIMO}
                  maxYear={ANIO_ACTUAL}
                  className="form-control form-control-sm"
                  value={periodoEdit}
                  onChange={(val) => setPeriodoEdit(val)}
                />
              </div>
              <div className="col-md-4">
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  className="form-control form-control-sm"
                  value={montoEdit}
                  onChange={(e) => {
                    // type="number" ignora maxLength, por eso se corta aquí.
                    if (e.target.value.length <= MAX_MONTO_LARGO) setMontoEdit(e.target.value);
                  }}
                  placeholder="Monto Declarado"
                />
              </div>
              <div className="col-md-4">
                <input
                  type="text"
                  readOnly
                  className="form-control form-control-sm fw-bold bg-light"
                  style={{ color: '#2563eb' }}
                  value={factorEdit}
                  title="Factor calculado automáticamente según monto declarado"
                />
              </div>

              <div className="col-md-4">
                <select
                  aria-label="Editar tipo de sociedad"
                  className="form-select form-select-sm"
                  value={tipoSociedadEdit}
                  onChange={(e) => setTipoSociedadEdit(e.target.value)}
                >
                  <option value="">Tipo sociedad (No especificada)</option>
                  <option value="A">A</option>
                  <option value="C">C</option>
                </select>
              </div>
              <div className="col-md-4">
                <InputFecha
                  ariaLabel="Editar fecha de pago (YYYY-MM-DD)"
                  minYear={ANIO_MINIMO}
                  maxYear={ANIO_ACTUAL}
                  className="form-control form-control-sm"
                  value={fechaPagoEdit}
                  onChange={(val) => setFechaPagoEdit(val)}
                />
              </div>
              {!esCargaMasivaEdicion && (
                <div className="col-md-4">
                  <input
                    type="text"
                    maxLength={MAX_FOLIO_LARGO}
                    className="form-control form-control-sm"
                    value={folioEdit}
                    onChange={(e) => setFolioEdit(e.target.value)}
                    placeholder={FOLIO_DEFECTO}
                  />
                </div>
              )}
              <div className="col-12">
                <input
                  type="text"
                  className="form-control form-control-sm"
                  value={observacionesEdit}
                  onChange={(e) => setObservacionesEdit(e.target.value)}
                  placeholder="Observaciones / Anotaciones"
                />
              </div>

              <div className="col-12 d-flex justify-content-end gap-2 mt-1">
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  disabled={guardandoEdicion}
                  onClick={() => setEditando(null)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-dark"
                  disabled={guardandoEdicion}
                  onClick={() => ejecutarActualizacion('parcial')}
                >
                  {guardandoEdicion ? 'Guardando...' : 'Actualizar cambios'}
                </button>
                <button
                  type="submit"
                  className="btn btn-sm fw-semibold text-white"
                  style={{ backgroundColor: '#f97316', borderColor: '#f97316' }}
                  disabled={guardandoEdicion}
                >
                  {guardandoEdicion ? 'Guardando...' : 'Guardar calificación'}
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0 small">
            <thead
              className="text-secondary"
              style={{
                backgroundColor: '#f8fafc',
                fontSize: '0.7rem',
                letterSpacing: '0.02em',
              }}
            >
              <tr>
                <th>ID</th>
                <th>RUT / EMISOR</th>
                <th>MERCADO</th>
                <th>PERÍODO</th>
                <th>FUENTE</th>
                <th>MONTO ($)</th>
                <th>FACTOR</th>
                <th>ESTADO</th>
                <th className="text-end">ACCIONES</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={9} className="text-center py-4 text-muted">
                    Buscando calificaciones...
                  </td>
                </tr>
              )}

              {!loading && filasVisibles.length === 0 && (
                <tr>
                  <td colSpan={9} className="text-center py-4 text-muted">
                    No se encontraron calificaciones con esos criterios.
                  </td>
                </tr>
              )}

              {!loading &&
                filasVisibles.map((item) => {
                  const verificada = item.informacion_verificada !== false;
                  const esHistorico = !verificada;
                  const eliminando = eliminandoId === item.id_calificacion;
                  const recienEliminado =
                    eliminadoExitosoId === item.id_calificacion && esHistorico;
                  const pidiendoConfirmacion =
                    confirmandoDeleteId === item.id_calificacion && !esHistorico;
                  const fuenteTexto = item.fuente || 'Certificado PDF';
                  const badgeFuente = obtenerClaseBadgeFuente(fuenteTexto);
                  const etiquetaFuente = formatearEtiquetaFuente(fuenteTexto);

                  return (
                    <tr key={item.id_calificacion}>
                      <td className="fw-bold text-nowrap" style={{ color: '#e11d48' }}>
                        #CAL-{item.id_calificacion}
                      </td>
                      <td>
                        <div className="fw-semibold text-dark">
                          {item.razon_social}
                        </div>
                        <div
                          className="text-muted"
                          style={{ fontSize: '0.75rem' }}
                        >
                          {item.rut_emisor}
                        </div>
                      </td>
                      <td className="text-dark">{item.mercado}</td>
                      <td className="fw-semibold" style={{ color: '#e11d48' }}>
                        {formatearPeriodoTabla(item.periodo_anual)}
                      </td>
                      <td>
                        <span className={`badge fw-semibold ${badgeFuente}`}>
                          {etiquetaFuente}
                        </span>
                      </td>
                      <td className="fw-semibold text-dark">
                        {formatearMoneda(item.monto_declarado)}
                      </td>
                      <td className="fw-bold" style={{ color: '#071d36' }}>
                        {formatearFactor(item.factor_calculado)}
                      </td>
                      <td>
                        <span
                          className={`badge fw-semibold ${
                            verificada
                              ? 'bg-success-subtle text-success border border-success-subtle'
                              : 'bg-secondary-subtle text-secondary border'
                          }`}
                        >
                          {verificada ? 'Verificado' : 'Histórico SII'}
                        </span>
                      </td>
                      <td className="text-end">
                        {pidiendoConfirmacion ? (
                          <div className="d-inline-flex gap-1 align-items-center">
                            <span
                              className="text-danger fw-semibold me-1"
                              style={{ fontSize: '0.72rem' }}
                            >
                              ¿Baja lógica?
                            </span>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger py-1 px-2"
                              style={{ fontSize: '0.72rem' }}
                              disabled={eliminando}
                              onClick={() => ejecutarSoftDelete(item)}
                            >
                              {eliminando ? '...' : 'Confirmar'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary py-1 px-2"
                              style={{ fontSize: '0.72rem' }}
                              disabled={eliminando}
                              onClick={() => setConfirmandoDeleteId(null)}
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <div className="d-inline-flex gap-1">
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-primary py-1 px-2"
                              style={{ fontSize: '0.72rem' }}
                              onClick={() => setItemModalDetalle(item)}
                              title="Ver detalle adicional"
                            >
                              Detalle
                            </button>
                            <button
                              type="button"
                              className={`btn btn-sm py-1 px-2 ${
                                esHistorico
                                  ? 'bg-secondary-subtle text-secondary border border-secondary-subtle opacity-50'
                                  : 'btn-outline-dark'
                              }`}
                              style={{
                                fontSize: '0.75rem',
                                cursor: esHistorico ? 'not-allowed' : 'pointer',
                              }}
                              disabled={esHistorico || eliminando}
                              onClick={() => iniciarEdicion(item)}
                              title={
                                esHistorico
                                  ? 'Registro en Histórico SII (no editable)'
                                  : 'Editar'
                              }
                            >
                              <svg
                                width="13"
                                height="13"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                              >
                                <path d="M12 20h9" />
                                <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
                              </svg>
                            </button>
                            <button
                              type="button"
                              className={`btn btn-sm py-1 px-2 ${
                                recienEliminado
                                  ? 'bg-success-subtle text-success border border-success-subtle opacity-75'
                                  : esHistorico
                                  ? 'bg-secondary-subtle text-secondary border border-secondary-subtle opacity-50'
                                  : 'btn-outline-danger bg-white'
                              }`}
                              style={{
                                fontSize: '0.75rem',
                                cursor: esHistorico ? 'not-allowed' : 'pointer',
                              }}
                              disabled={eliminando || esHistorico}
                              onClick={() =>
                                setConfirmandoDeleteId(item.id_calificacion)
                              }
                              title={
                                recienEliminado
                                  ? 'Eliminación lógica exitosa (registro en Histórico SII)'
                                  : esHistorico
                                  ? 'Registro en Histórico SII (ya dado de baja)'
                                  : 'Eliminar calificación'
                              }
                            >
                              {eliminando ? (
                                '...'
                              ) : recienEliminado ? (
                                <svg
                                  width="13"
                                  height="13"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2.2"
                                >
                                  <polyline points="20 6 9 17 4 12" />
                                </svg>
                              ) : (
                                <svg
                                  width="13"
                                  height="13"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                >
                                  <polyline points="3 6 5 6 21 6" />
                                  <path d="M19 6l-1 14H6L5 6" />
                                  <path d="M10 11v6" />
                                  <path d="M14 11v6" />
                                  <path d="M9 6V4h6v2" />
                                </svg>
                              )}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>

        {/* Modal de Detalle Adicional */}
        {itemModalDetalle && detalleModalParseado && (
          <div
            className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-3"
            style={{
              backgroundColor: 'rgba(15, 23, 42, 0.5)',
              zIndex: 1050,
              overscrollBehavior: 'contain',
            }}
            role="dialog"
            aria-modal="true"
            aria-label={`Detalle adicional de calificación ${itemModalDetalle.id_calificacion}`}
            onClick={() => setItemModalDetalle(null)}
            onWheel={(e) => e.stopPropagation()}
          >
            <div
              className="card border-0 shadow-lg rounded-3 bg-white w-100"
              style={{ maxWidth: '520px' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="card-header bg-white d-flex justify-content-between align-items-center py-3 px-4">
                <div className="d-flex align-items-center gap-2">
                  <h6 className="fw-bold text-dark mb-0">
                    Detalle Adicional — #CAL-{itemModalDetalle.id_calificacion}
                  </h6>
                  <span
                    className={`badge ${
                      itemModalDetalle.informacion_verificada === false
                        ? 'bg-secondary-subtle text-secondary border'
                        : 'bg-success-subtle text-success border border-success-subtle'
                    }`}
                  >
                    {itemModalDetalle.informacion_verificada === false
                      ? 'Histórico SII'
                      : 'Verificado'}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-close"
                  aria-label="Cerrar"
                  onClick={() => setItemModalDetalle(null)}
                />
              </div>
              <div className="card-body p-4 small">
                <div className="mb-2">
                  <strong className="text-dark">Emisor:</strong>{' '}
                  {itemModalDetalle.razon_social} ({itemModalDetalle.rut_emisor})
                </div>
                <div className="mb-2">
                  <strong className="text-dark">Mercado / Período:</strong>{' '}
                  {itemModalDetalle.mercado} ·{' '}
                  {formatearPeriodoTabla(itemModalDetalle.periodo_anual)}
                </div>
                <div className="mb-2">
                  <strong className="text-dark">Fuente:</strong>{' '}
                  {formatearEtiquetaFuente(itemModalDetalle.fuente || 'Certificado PDF')}
                </div>
                {itemModalDetalle.folio_certificado?.trim() && (
                  <div className="mb-2">
                    <strong className="text-dark">Folio Certificado:</strong>{' '}
                    {itemModalDetalle.folio_certificado.trim()}
                  </div>
                )}
                {itemModalDetalle.archivo_carga_masiva?.trim() && (
                  <div className="mb-2">
                    <strong className="text-dark">Archivo Carga Masiva:</strong>{' '}
                    {itemModalDetalle.archivo_carga_masiva.trim()}
                  </div>
                )}
                <div className="mb-2">
                  <strong className="text-dark">Fecha de Registro:</strong>{' '}
                  {formatearFechaRegistroCalificacion(
                    itemModalDetalle.fecha_registro
                  )}
                </div>
                <hr className="my-3" />
                <div className="mb-2">
                  <strong className="text-dark">Tipo de Sociedad:</strong>{' '}
                  {detalleModalParseado.tipoSociedad || 'No especificada'}
                </div>
                <div className="mb-2">
                  <strong className="text-dark">Fecha de Pago:</strong>{' '}
                  {detalleModalParseado.fechaPago || 'No especificada'}
                </div>
                <div className="mb-1">
                  <strong className="text-dark">Observaciones:</strong>
                  <div
                    className="mt-1 p-2 pe-3 rounded bg-light border text-secondary"
                    style={{
                      maxHeight: '110px',
                      overflowY: 'auto',
                      overscrollBehavior: 'contain',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {detalleModalParseado.observaciones || 'Sin observaciones'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {!loading && totalRegistros > 0 && (
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mt-3 pt-2 border-top small">
            <div className="d-flex align-items-center gap-2 text-muted">
              <span>
                Mostrando{' '}
                <strong className="text-dark">
                  {indiceInicio + 1}–{indiceFin}
                </strong>{' '}
                de <strong className="text-dark">{totalRegistros}</strong>
              </span>
              <select
                aria-label="Filas por página"
                className="form-select form-select-sm w-auto py-0"
                style={{ fontSize: '0.78rem' }}
                value={filasPorPagina}
                onChange={(e) => {
                  setFilasPorPagina(Number(e.target.value));
                  setPaginaActual(1);
                }}
              >
                <option value={5}>5 / pág.</option>
                <option value={10}>10 / pág.</option>
                <option value={20}>20 / pág.</option>
                <option value={50}>50 / pág.</option>
              </select>
            </div>

            <div className="d-flex align-items-center gap-1">
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary py-1 px-2"
                disabled={paginaSegura <= 1}
                onClick={() => setPaginaActual((p) => Math.max(1, p - 1))}
              >
                Anterior
              </button>
              <span className="px-2 fw-semibold text-dark">
                Página {paginaSegura} de {totalPaginas}
              </span>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary py-1 px-2"
                disabled={paginaSegura >= totalPaginas}
                onClick={() =>
                  setPaginaActual((p) => Math.min(totalPaginas, p + 1))
                }
              >
                Siguiente
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default CalificacionesDetalle;

import React, { useEffect, useRef, useState } from 'react';
import api from '../services/api';

interface CargaMasivaProps {
  onCargaExitosa?: (mensaje?: string) => void;
}

interface FilaPreview {
  rut_emisor?: string | null;
  razon_social?: string | null;
  mercado?: string | null;
  periodo_anual?: string | null;
  monto_declarado?: string | number | null;
  tipo_calificacion?: string | null;
  factor_preview?: string | number | null;
  fuera_de_rango?: boolean;
  detalle_preview?: string | null;
}

interface ConflictoAutoria {
  fila?: number;
  rut_emisor?: string;
  razon_social?: string;
  periodo_anual?: string;
  motivo?: string;
}

const MAX_TAMANO_BYTES = 25 * 1024 * 1024;
const DURACION_EXITO_MS = 5000;
const DURACION_ERROR_MS = 8000;
const TIEMPO_MINIMO_CARGA_MS = 700;
const REGEX_RUT = /^(?=[0-9\-kK]{7,15}$)[0-9\-]+-?[kK]?$/;
const REGEX_RAZON_SOCIAL = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9\s.,&\-()]{3,150}$/;

function limpiarDetalleSinFolio(raw?: string | null): string {
  if (!raw) return '—';
  const partes = String(raw)
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean)
    .filter((p) => !/^folio[_\s]+certificado\s*:/i.test(p));
  return partes.length > 0 ? partes.join(' | ') : '—';
}

function validarFilasPreview(filas: FilaPreview[]): string {
  for (let i = 0; i < filas.length; i += 1) {
    const fila = filas[i] ?? {};
    const rut = String(fila.rut_emisor ?? '').trim();
    const razon = String(fila.razon_social ?? '').trim();

    if (rut && !REGEX_RUT.test(rut)) {
      return `Fila ${i + 1}: RUT/identificador inválido (${rut}). No se permiten puntos.`;
    }
    if (razon && !REGEX_RAZON_SOCIAL.test(razon)) {
      return `Fila ${i + 1}: razón social inválida o supera los 150 caracteres.`;
    }
  }
  return '';
}

// Fila con errores de validación que devuelve el backend (todos los campos malos de la fila).
interface ErrorFila {
  fila: number;
  rut_emisor?: string;
  periodo_anual?: string;
  campos: string[];
  motivos: string[];
}

export const CargaMasiva: React.FC<CargaMasivaProps> = ({ onCargaExitosa }) => {
  const inputFileRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const cleanupCargaTimerRef = useRef<number | null>(null);

  const [archivo, setArchivo] = useState<File | null>(null);
  const [filasPreview, setFilasPreview] = useState<FilaPreview[]>([]);
  const [conflictosAutoria, setConflictosAutoria] = useState<ConflictoAutoria[]>([]);
  // Lista de errores por fila que devuelve el backend (se muestran todos de una vez).
  const [erroresFilas, setErroresFilas] = useState<ErrorFila[]>([]);
  const [arrastrando, setArrastrando] = useState(false);

  const [cargandoPreview, setCargandoPreview] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const [progresoSubida, setProgresoSubida] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Éxito: se oculta a los 5 s.
  useEffect(() => {
    if (!successMsg) return;
    const timer = window.setTimeout(() => setSuccessMsg(''), DURACION_EXITO_MS);
    return () => window.clearTimeout(timer);
  }, [successMsg]);

  // Error: se oculta a los 8 s, salvo que traiga tabla (conflictos o filas con error):
  // en ese caso queda fija hasta elegir otro archivo, cancelar o presionar Esc.
  useEffect(() => {
    if (!errorMsg) return;
    if (conflictosAutoria.length > 0 || erroresFilas.length > 0) return;
    const timer = window.setTimeout(() => setErrorMsg(''), DURACION_ERROR_MS);
    return () => window.clearTimeout(timer);
  }, [errorMsg, conflictosAutoria, erroresFilas]);

  useEffect(() => {
    return () => {
      if (cleanupCargaTimerRef.current !== null) {
        window.clearTimeout(cleanupCargaTimerRef.current);
      }
    };
  }, []);

  const cancelarSubida = () => {
    if (cleanupCargaTimerRef.current !== null) {
      window.clearTimeout(cleanupCargaTimerRef.current);
      cleanupCargaTimerRef.current = null;
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setSubiendo(false);
    setCargandoPreview(false);
    setProgresoSubida(null);
    setArchivo(null);
    setFilasPreview([]);
    setConflictosAutoria([]);
    setErroresFilas([]);
    setErrorMsg('');
    setSuccessMsg('');
    if (inputFileRef.current) {
      inputFileRef.current.value = '';
    }
  };

  useEffect(() => {
    if (
      !archivo &&
      !subiendo &&
      !cargandoPreview &&
      conflictosAutoria.length === 0 &&
      erroresFilas.length === 0
    ) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cancelarSubida();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [archivo, subiendo, cargandoPreview, conflictosAutoria.length, erroresFilas.length]);

  // Cierra el panel rojo (y sus tablas) sin tocar el resto de la carga.
  const cerrarAlertaError = () => {
    setErrorMsg('');
    setErroresFilas([]);
    setConflictosAutoria([]);
  };

  const procesarArchivo = async (file: File | null) => {
    if (cleanupCargaTimerRef.current !== null) {
      window.clearTimeout(cleanupCargaTimerRef.current);
      cleanupCargaTimerRef.current = null;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setConflictosAutoria([]);
    setErroresFilas([]);
    setProgresoSubida(null);
    setFilasPreview([]);
    setArchivo(null);

    if (!file) {
      if (inputFileRef.current) inputFileRef.current.value = '';
      return;
    }

    const nombreLower = file.name.toLowerCase();
    if (!nombreLower.endsWith('.csv') && !nombreLower.endsWith('.xlsx')) {
      if (inputFileRef.current) inputFileRef.current.value = '';
      setErrorMsg('Solo se admiten archivos .csv o .xlsx.');
      return;
    }

    if (file.size > MAX_TAMANO_BYTES) {
      if (inputFileRef.current) inputFileRef.current.value = '';
      setErrorMsg('El archivo supera el límite máximo de 25MB.');
      return;
    }

    setCargandoPreview(true);
    try {
      const formData = new FormData();
      formData.append('archivo_masivo', file);
      formData.append('preview', 'true');

      const res = await api.post('carga_masiva/', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      const filas: FilaPreview[] = Array.isArray(res.data?.preview)
        ? res.data.preview
        : [];

      const errorFila = validarFilasPreview(filas);
      if (errorFila) {
        if (inputFileRef.current) inputFileRef.current.value = '';
        setErrorMsg(errorFila);
        return;
      }

      setArchivo(file);
      setFilasPreview(filas);
    } catch (err: any) {
      if (inputFileRef.current) inputFileRef.current.value = '';
      const errores = err?.response?.data?.errores_filas;
      setErroresFilas(Array.isArray(errores) ? errores : []);
      setErrorMsg(
        err?.response?.data?.error ||
          err?.response?.data?.detail ||
          err?.message ||
          'No se pudo generar la vista previa del archivo.'
      );
    } finally {
      setCargandoPreview(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setArrastrando(false);
    const fileDropped = e.dataTransfer.files?.[0] ?? null;
    procesarArchivo(fileDropped);
  };

  const handleSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (subiendo || cargandoPreview) return;

    if (cleanupCargaTimerRef.current !== null) {
      window.clearTimeout(cleanupCargaTimerRef.current);
      cleanupCargaTimerRef.current = null;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setConflictosAutoria([]);
    setErroresFilas([]);

    if (!archivo) {
      setErrorMsg('Selecciona o arrastra un archivo .csv o .xlsx primero.');
      return;
    }

    const errorFila = validarFilasPreview(filasPreview);
    if (errorFila) {
      setErrorMsg(errorFila);
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const inicioSubida = Date.now();
    setSubiendo(true);
    setProgresoSubida(0);

    try {
      const formData = new FormData();
      formData.append('archivo_masivo', archivo);

      const res = await api.post('carga_masiva/', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        signal: controller.signal,
        onUploadProgress: (progressEvent) => {
          const total = progressEvent.total || archivo.size || 0;
          if (total > 0) {
            const pct = Math.min(
              100,
              Math.max(0, Math.round((progressEvent.loaded * 100) / total))
            );
            setProgresoSubida(pct);
          }
        },
      });

      setProgresoSubida(100);

      const transcurrido = Date.now() - inicioSubida;
      const esperaRestante = Math.max(0, TIEMPO_MINIMO_CARGA_MS - transcurrido);

      const msg =
        res.data?.mensaje ||
        `Carga masiva procesada (${filasPreview.length} registros).`;

      cleanupCargaTimerRef.current = window.setTimeout(() => {
        setSuccessMsg(msg);
        setArchivo(null);
        setFilasPreview([]);
        setConflictosAutoria([]);
        setErroresFilas([]);
        setProgresoSubida(null);
        setSubiendo(false);
        if (inputFileRef.current) inputFileRef.current.value = '';
        window.dispatchEvent(new Event('auditoria:actualizar'));
        if (onCargaExitosa) onCargaExitosa(msg);
        cleanupCargaTimerRef.current = null;
      }, esperaRestante);
    } catch (error: any) {
      setProgresoSubida(null);
      setSubiendo(false);
      if (error?.code === 'ERR_CANCELED' || error?.name === 'CanceledError') {
        setErrorMsg('Subida cancelada.');
        return;
      }

      const data = error?.response?.data;
      const conflictos: ConflictoAutoria[] = Array.isArray(data?.conflictos_autoria)
        ? data.conflictos_autoria
        : [];

      if (error?.response?.status === 409 || conflictos.length > 0) {
        setConflictosAutoria(conflictos);
        setErrorMsg(
          data?.error ||
            'Carga bloqueada: existen calificaciones registradas por otro corredor.'
        );
        window.dispatchEvent(new Event('auditoria:actualizar'));
        return;
      }

      setErroresFilas(Array.isArray(data?.errores_filas) ? data.errores_filas : []);
      setErrorMsg(
        data?.error ||
          data?.detail ||
          'Error al procesar la carga masiva.'
      );
    } finally {
      abortControllerRef.current = null;
    }
  };

  const porcentajeVisible =
    progresoSubida !== null ? progresoSubida : subiendo ? 100 : null;

  return (
    <div className="card border-0 shadow-sm rounded-3 bg-white">
      <div className="card-body p-4">
        <div className="d-flex align-items-center gap-2 mb-1">
          <span style={{ color: '#2563eb' }}>
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
              <polyline points="12 16 12 11" />
              <polyline points="9.5 13.5 12 11 14.5 13.5" />
            </svg>
          </span>
          <h6 className="fw-bold text-dark mb-0">
            Carga Masiva Estandarizada (CSV / XLSX)
          </h6>
        </div>
        <p className="text-muted small mb-3">
          Valida estructura de columnas, tipos de datos y calcula factores por lote.
          (Folio deshabilitado en carga masiva)
        </p>

        {errorMsg && (
          <div className="alert alert-danger py-2 px-3 small mb-3">
            <div className="d-flex justify-content-between align-items-start gap-2">
              <div className="fw-semibold">{errorMsg}</div>
              <button
                type="button"
                className="btn-close flex-shrink-0"
                style={{ fontSize: '0.65rem' }}
                aria-label="Cerrar mensaje de error"
                title="Cerrar"
                onClick={cerrarAlertaError}
              />
            </div>
            {erroresFilas.length > 0 && (
              <div
                className="table-responsive mt-2 bg-white rounded border overflow-auto"
                style={{ maxHeight: '240px' }}
              >
                <table className="table table-sm mb-0" style={{ fontSize: '0.72rem' }}>
                  <thead className="table-light">
                    <tr>
                      <th className="py-1 px-2">Fila</th>
                      <th className="py-1 px-2">RUT</th>
                      <th className="py-1 px-2">Período</th>
                      <th className="py-1 px-2">Campos con error</th>
                      <th className="py-1 px-2">Motivo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {erroresFilas.map((ef) => (
                      <tr key={ef.fila}>
                        <td className="py-1 px-2 fw-semibold">{ef.fila}</td>
                        <td className="py-1 px-2 text-nowrap">{ef.rut_emisor || '—'}</td>
                        <td className="py-1 px-2 text-nowrap">{ef.periodo_anual || '—'}</td>
                        <td className="py-1 px-2">
                          {ef.campos.map((c) => (
                            <span key={c} className="badge bg-danger-subtle text-danger border me-1">
                              {c}
                            </span>
                          ))}
                        </td>
                        <td className="py-1 px-2">
                          {ef.motivos.map((m, i) => (
                            <div key={i}>{m}</div>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {conflictosAutoria.length > 0 && (
              <div className="table-responsive mt-2 bg-white rounded border">
                <table className="table table-sm mb-0" style={{ fontSize: '0.72rem' }}>
                  <thead className="table-light">
                    <tr>
                      <th className="py-1 px-2">Fila</th>
                      <th className="py-1 px-2">RUT</th>
                      <th className="py-1 px-2">Período</th>
                      <th className="py-1 px-2">Motivo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {conflictosAutoria.map((c, i) => (
                      <tr key={i}>
                        <td className="py-1 px-2 fw-semibold">{c.fila ?? '—'}</td>
                        <td className="py-1 px-2">{c.rut_emisor || '—'}</td>
                        <td className="py-1 px-2">{c.periodo_anual || '—'}</td>
                        <td className="py-1 px-2">
                          {c.motivo || 'Ya registrada por otro corredor.'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        {successMsg && (
          <div className="alert alert-success py-2 px-3 small mb-3">
            {successMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="row g-3">
          <div className="col-12">
            <input
              ref={inputFileRef}
              type="file"
              accept=".csv,.xlsx"
              className="d-none"
              onChange={(e) => procesarArchivo(e.target.files?.[0] ?? null)}
            />

            <div
              role="button"
              tabIndex={0}
              onClick={() => inputFileRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  inputFileRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setArrastrando(true);
              }}
              onDragLeave={() => setArrastrando(false)}
              onDrop={handleDrop}
              className="rounded-3 text-center p-4"
              style={{
                backgroundColor: arrastrando ? '#eff6ff' : '#f8fafc',
                border: `2px dashed ${arrastrando ? '#2563eb' : '#94a3b8'}`,
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
            >
              <div className="d-inline-flex justify-content-center mb-2 text-secondary">
                <svg
                  width="34"
                  height="34"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                >
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                  <line x1="12" y1="17" x2="12" y2="11" />
                  <polyline points="9.5 13.5 12 11 14.5 13.5" />
                </svg>
              </div>

              <div className="fw-semibold text-dark small mb-2">
                {cargandoPreview
                  ? 'Validando archivo y generando vista previa...'
                  : archivo
                    ? `Archivo listo: ${archivo.name}`
                    : 'Arrastre su archivo aquí o haga clic para subir'}
              </div>

              <span
                className="badge fw-semibold px-3 py-1 rounded-2"
                style={{
                  backgroundColor: '#64748b',
                  color: '#ffffff',
                  fontSize: '0.72rem',
                }}
              >
                Formatos soportados: .XLSX, .CSV (Máx 25MB)
              </span>
            </div>

            {porcentajeVisible !== null && (
              <div className="mt-2">
                <div className="d-flex justify-content-between align-items-center small mb-1">
                  <span className="text-muted">
                    Procesando y validando estructura...
                  </span>
                  <span
                    className="fw-bold"
                    style={{
                      color: porcentajeVisible === 100 ? '#15803d' : '#071d36',
                    }}
                  >
                    {porcentajeVisible}%
                  </span>
                </div>
                <div
                  className="progress rounded-pill"
                  style={{ height: '6px', backgroundColor: '#e2e8f0' }}
                >
                  <div
                    className="progress-bar"
                    role="progressbar"
                    aria-valuenow={porcentajeVisible}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    style={{
                      width: `${porcentajeVisible}%`,
                      backgroundColor:
                        porcentajeVisible === 100 ? '#15803d' : '#071d36',
                      transition: 'width 0.2s ease',
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          {filasPreview.length > 0 && (
            <div className="col-12">
              <div className="d-flex justify-content-between align-items-center mb-1 small text-muted">
                <span>Vista previa normalizada ({filasPreview.length} filas)</span>
                <span>Fechas en formato YYYY-MM-DD</span>
              </div>

              <div
                className="table-responsive border rounded-2"
                style={{ maxHeight: '190px', overflowY: 'auto', overflowX: 'auto' }}
              >
                <table
                  className="table table-sm table-hover align-middle mb-0"
                  style={{ fontSize: '0.72rem' }}
                >
                  <thead className="table-light sticky-top">
                    <tr>
                      <th className="py-1 px-2 text-nowrap">RUT</th>
                      <th className="py-1 px-2 text-nowrap">Emisor</th>
                      <th className="py-1 px-2 text-nowrap">Mercado</th>
                      <th className="py-1 px-2 text-nowrap">Período</th>
                      <th className="py-1 px-2 text-nowrap text-end">Monto</th>
                      <th className="py-1 px-2 text-nowrap text-end">Factor</th>
                      <th className="py-1 px-2 text-nowrap" style={{ minWidth: '170px' }}>
                        Detalle
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filasPreview.map((fila, idx) => (
                      <tr key={idx}>
                        <td className="py-1 px-2 text-nowrap">{fila.rut_emisor || '—'}</td>
                        <td className="py-1 px-2 text-nowrap">{fila.razon_social || '—'}</td>
                        <td className="py-1 px-2 text-nowrap">{fila.mercado || '—'}</td>
                        <td className="py-1 px-2 text-nowrap">{fila.periodo_anual || '—'}</td>
                        <td className="py-1 px-2 text-nowrap text-end">
                          {fila.monto_declarado ?? '—'}
                        </td>
                        <td
                          className={`py-1 px-2 text-nowrap text-end fw-bold ${
                            fila.fuera_de_rango ? 'text-danger' : 'text-primary'
                          }`}
                        >
                          {fila.factor_preview ?? '0.00000000'}
                        </td>
                        <td
                          className="py-1 px-2 text-nowrap text-muted"
                          style={{ minWidth: '170px' }}
                          title={limpiarDetalleSinFolio(fila.detalle_preview)}
                        >
                          {limpiarDetalleSinFolio(fila.detalle_preview)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {archivo && (
            <div className="col-12 d-flex flex-column flex-sm-row gap-2">
              <button
                type="submit"
                className="btn btn-sm fw-semibold text-white flex-grow-1 py-2"
                style={{ backgroundColor: '#071d36', borderColor: '#071d36' }}
                disabled={subiendo || cargandoPreview}
              >
                {subiendo ? 'Procesando archivo...' : 'Subir y Validar Carga Masiva'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary py-2 px-3"
                onClick={cancelarSubida}
              >
                {subiendo ? 'Cancelar subida' : 'Cancelar'}
              </button>
            </div>
          )}
        </form>
      </div>
    </div>
  );
};

export default CargaMasiva;
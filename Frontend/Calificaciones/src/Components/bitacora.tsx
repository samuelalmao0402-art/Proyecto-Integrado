import React, { useEffect, useMemo, useState } from 'react';
import api from '../services/api';
import ExportarBitacora from './exportarBitacora';

interface RegistroBitacora {
  id: number | string;
  usuario?: string;
  email?: string;
  fecha?: string;
  accion?: string;
  tipo_archivo?: string;
  detalle?: string;
}

interface RespuestaPaginadaBitacora {
  count?: number;
  next?: string | null;
  previous?: string | null;
  results?: RegistroBitacora[];
}

type FiltroAccion = 'TODOS' | 'BLOQUEOS' | 'CARGA_MASIVA' | 'BAJAS';

function obtenerBadgeAccion(accion: string): string {
  const upper = accion.toUpperCase();
  if (
    upper.includes('BLOQUEADA') ||
    upper.includes('CONFLICTO') ||
    upper.includes('RECHAZ') ||
    upper.includes('DENEG')
  ) {
    return 'bg-danger text-white';
  }
  if (upper.includes('DELETE') || upper.includes('SOFT_DELETE')) {
    return 'bg-warning text-dark';
  }
  if (upper.includes('BULK') || upper.includes('MASIVA')) {
    return 'bg-info text-dark';
  }
  return 'bg-primary text-white';
}

function esEventoBloqueo(accion: string): boolean {
  const upper = accion.toUpperCase();
  return (
    upper.includes('BLOQUEADA') ||
    upper.includes('CONFLICTO') ||
    upper.includes('RECHAZ') ||
    upper.includes('DENEG')
  );
}

function inferirTipoArchivo(reg: RegistroBitacora): string {
  if (reg.tipo_archivo && String(reg.tipo_archivo).trim()) {
    return String(reg.tipo_archivo).trim();
  }
  const detalleUpper = (reg.detalle || '').toUpperCase();
  const accionUpper = (reg.accion || '').toUpperCase();

  if (detalleUpper.includes('.XLSX') || accionUpper.includes('BULK')) return 'XLSX';
  if (detalleUpper.includes('.CSV')) return 'CSV';
  if (detalleUpper.includes('.PDF') || accionUpper.includes('CALIFICACION')) return 'PDF';
  if (accionUpper.includes('SOFT_DELETE')) return 'DJ';
  return 'SISTEMA';
}

export const Bitacora: React.FC = () => {
  const [registros, setRegistros] = useState<RegistroBitacora[]>([]);
  const [pagina, setPagina] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [totalRegistros, setTotalRegistros] = useState(0);
  const [haySiguiente, setHaySiguiente] = useState(false);
  const [hayAnterior, setHayAnterior] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [filtroAccion, setFiltroAccion] = useState<FiltroAccion>('TODOS');

  const totalPaginas = Math.max(1, Math.ceil(totalRegistros / pageSize));

  const cargarBitacora = async (numPagina = pagina, tamPagina = pageSize) => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.get<RespuestaPaginadaBitacora | RegistroBitacora[]>(
        '/admin/bitacora/',
        {
          params: {
            page: numPagina,
            page_size: tamPagina,
          },
        }
      );

      if (Array.isArray(res.data)) {
        setRegistros(res.data);
        setTotalRegistros(res.data.length);
        setHaySiguiente(false);
        setHayAnterior(false);
      } else {
        setRegistros(res.data.results || []);
        setTotalRegistros(res.data.count ?? 0);
        setHaySiguiente(Boolean(res.data.next));
        setHayAnterior(Boolean(res.data.previous));
      }
    } catch (err: any) {
      setErrorMsg(
        err.response?.data?.error ||
          err.response?.data?.detail ||
          'No se pudo obtener el historial de bitácora.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    cargarBitacora(pagina, pageSize);
  }, [pagina, pageSize]);

  useEffect(() => {
    const onActualizar = () => {
      if (pagina !== 1) {
        setPagina(1);
      } else {
        cargarBitacora(1, pageSize);
      }
    };

    window.addEventListener('auditoria:actualizar', onActualizar);
    return () => {
      window.removeEventListener('auditoria:actualizar', onActualizar);
    };
  }, [pagina, pageSize]);

  const registrosFiltrados = useMemo(() => {
    if (filtroAccion === 'TODOS') return registros;
    return registros.filter((reg) => {
      const upper = (reg.accion || '').toUpperCase();
      if (filtroAccion === 'BLOQUEOS') return esEventoBloqueo(upper);
      if (filtroAccion === 'CARGA_MASIVA') {
        return !esEventoBloqueo(upper) && (upper.includes('MASIVA') || upper.includes('BULK'));
      }
      if (filtroAccion === 'BAJAS') {
        return upper.includes('DELETE') || upper.includes('SOFT_DELETE');
      }
      return true;
    });
  }, [registros, filtroAccion]);

  const bloqueosEnPagina = useMemo(
    () => registros.filter((r) => esEventoBloqueo(r.accion || '')).length,
    [registros]
  );

  return (
    <div className="card border-0 shadow-sm rounded-3 bg-white">
      <div className="card-body p-4">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div className="d-flex align-items-center gap-2 flex-wrap">
            <span className="d-inline-flex align-items-center" style={{ color: '#f59e0b' }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <polyline points="10 13 8 15 10 17" />
                <polyline points="14 13 16 15 14 17" />
              </svg>
            </span>
            <h6 className="fw-bold mb-0 text-dark">
              Bitácora Inmutable de Auditoría Fiscal (LOG_AUDITORIA)
            </h6>
            {totalRegistros > 0 && (
              <span className="badge bg-light text-dark border">
                {totalRegistros} eventos
              </span>
            )}
            {bloqueosEnPagina > 0 && (
              <span className="badge bg-danger-subtle text-danger border border-danger-subtle">
                {bloqueosEnPagina} bloqueo(s) en vista
              </span>
            )}
          </div>

          <div className="d-flex align-items-center gap-2 flex-wrap">
            <select
              aria-label="Filtrar por tipo de evento"
              className="form-select form-select-sm"
              style={{ width: 'auto' }}
              value={filtroAccion}
              onChange={(e) => setFiltroAccion(e.target.value as FiltroAccion)}
            >
              <option value="TODOS">Todos los eventos</option>
              <option value="BLOQUEOS">Bloqueos / Conflictos (409)</option>
              <option value="CARGA_MASIVA">Cargas masivas</option>
              <option value="BAJAS">Bajas / Soft delete</option>
            </select>
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              disabled={loading}
              onClick={() => cargarBitacora(pagina, pageSize)}
            >
              {loading ? 'Actualizando...' : 'Actualizar'}
            </button>
            <select
              aria-label="Registros por sección"
              className="form-select form-select-sm"
              style={{ width: 'auto' }}
              value={pageSize}
              onChange={(e) => {
                setPagina(1);
                setPageSize(Number(e.target.value));
              }}
            >
              <option value={15}>15 por sección</option>
              <option value={30}>30 por sección</option>
              <option value={50}>50 por sección</option>
            </select>
            <ExportarBitacora onError={setErrorMsg} />
          </div>
        </div>

        {errorMsg && (
          <div className="alert alert-danger py-2 px-3 small mb-3">{errorMsg}</div>
        )}

        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0 small">
            <thead
              className="table-light text-secondary"
              style={{ fontSize: '0.72rem', letterSpacing: '0.02em' }}
            >
              <tr>
                <th>ID LOG</th>
                <th>FECHA EVENTO</th>
                <th>USUARIO</th>
                <th>ACCIÓN REALIZADA</th>
                <th>TIPO ARCHIVO</th>
                <th>DETALLE DE TRAZABILIDAD</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={6} className="text-center py-4 text-muted">
                    Cargando registros de auditoría...
                  </td>
                </tr>
              )}

              {!loading && registrosFiltrados.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-center py-4 text-muted">
                    {filtroAccion === 'TODOS'
                      ? 'No hay registros en la bitácora.'
                      : 'No hay eventos que coincidan con el filtro en esta página.'}
                  </td>
                </tr>
              )}

              {!loading &&
                registrosFiltrados.map((reg) => {
                  const numId = Number(reg.id);
                  const codigoFormateado = !Number.isNaN(numId)
                    ? `#LOG-${String(numId).padStart(4, '0')}`
                    : String(reg.id);
                  const accionTexto = reg.accion || 'EVENTO';
                  const tipoArchivoTexto = inferirTipoArchivo(reg);
                  const esBloqueo = esEventoBloqueo(accionTexto);

                  return (
                    <tr
                      key={reg.id}
                      className={esBloqueo ? 'table-danger bg-opacity-25' : undefined}
                    >
                      <td className="fw-semibold" style={{ color: '#e11d48' }}>
                        {codigoFormateado}
                      </td>
                      <td className="text-dark">{reg.fecha || '—'}</td>
                      <td className="text-dark">
                        {reg.usuario || reg.email ? (
                          <div>
                            {reg.usuario && (
                              <div className="fw-semibold text-dark">{reg.usuario}</div>
                            )}
                            {reg.email && (
                              <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                                {reg.email}
                              </div>
                            )}
                          </div>
                        ) : (
                          'Sistema'
                        )}
                      </td>
                      <td>
                        <span
                          className={`badge fw-semibold ${obtenerBadgeAccion(
                            accionTexto
                          )}`}
                        >
                          {accionTexto}
                        </span>
                      </td>
                      <td className="text-dark">{tipoArchivoTexto}</td>
                      <td className="text-dark">{reg.detalle || '—'}</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>

        {(hayAnterior || haySiguiente || totalRegistros > pageSize) && (
          <div className="d-flex justify-content-between align-items-center mt-3 small">
            <span className="text-muted">
              Sección {pagina} de {totalPaginas}
            </span>
            <div className="d-flex gap-2">
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                disabled={!hayAnterior || loading}
                onClick={() => setPagina((p) => Math.max(1, p - 1))}
              >
                Anterior
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                disabled={!haySiguiente || loading}
                onClick={() => setPagina((p) => p + 1)}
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

export default Bitacora;
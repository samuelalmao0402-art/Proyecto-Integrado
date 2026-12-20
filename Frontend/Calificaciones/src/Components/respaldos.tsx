import React, { useEffect, useState } from 'react';
import api from '../services/api';

interface RespaldoItem {
  id: string;
  id_num?: number;
  fecha: string;
  ruta: string;
  estado: string;
}

export const Respaldos: React.FC = () => {
  const [respaldos, setRespaldos] = useState<RespaldoItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [ejecutando, setEjecutando] = useState(false);
  const [depurando, setDepurando] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  // La alerta se oculta sola a los 8 s.
  useEffect(() => {
    if (!errorMsg) return;
    const t = setTimeout(() => setErrorMsg(''), 8000);
    return () => clearTimeout(t);
  }, [errorMsg]);
  // La alerta se oculta sola a los 5 s.
  useEffect(() => {
    if (!successMsg) return;
    const t = setTimeout(() => setSuccessMsg(''), 5000);
    return () => clearTimeout(t);
  }, [successMsg]);

  // Modal de confirmación de depuración (evita borrar por accidente).
  const [modalDepuracion, setModalDepuracion] = useState(false);
  const [contandoCandidatos, setContandoCandidatos] = useState(false);
  const [candidatos, setCandidatos] = useState<number | null>(null);
  const [fechaCorte, setFechaCorte] = useState('');

  const cargarRespaldos = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.get<RespaldoItem[]>('/admin/respaldos/');
      setRespaldos(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      setErrorMsg(
        err.response?.data?.error ||
          err.response?.data?.detail ||
          'Error en la carga de respaldos.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    cargarRespaldos();
  }, []);

  const handleEjecutarBackup = async () => {
    setEjecutando(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post('/admin/respaldos/', {});
      setSuccessMsg(
        res.data?.mensaje ||
          'Respaldo de base de datos registrado en Neon exitosamente.'
      );
      await cargarRespaldos();
      window.dispatchEvent(new Event('auditoria:actualizar'));
    } catch (err: any) {
      const status = err.response?.status;
      if (status === 403) {
        setErrorMsg(
          err.response?.data?.detail ||
            err.response?.data?.error ||
            'Acceso denegado (403): verifica que tu sesión tenga permisos de administrador.'
        );
      } else {
        setErrorMsg(
          err.response?.data?.error ||
            'Error interno al registrar la copia de seguridad.'
        );
      }
    } finally {
      setEjecutando(false);
    }
  };

  const abrirModalDepuracion = async () => {
    setErrorMsg('');
    setSuccessMsg('');
    setCandidatos(null);
    setFechaCorte('');
    setModalDepuracion(true);
    setContandoCandidatos(true);
    try {
      // Solo cuenta, no borra nada.
      const res = await api.get<{ candidatos: number; fecha_corte: string }>(
        '/admin/respaldos/',
        { params: { preview_depuracion: 1 } }
      );
      setCandidatos(res.data?.candidatos ?? 0);
      setFechaCorte(res.data?.fecha_corte || '');
    } catch {
      // Si falla el conteo, el modal igual permite confirmar con un texto genérico.
      setCandidatos(null);
    } finally {
      setContandoCandidatos(false);
    }
  };

  const cerrarModalDepuracion = () => {
    if (depurando) return;
    setModalDepuracion(false);
  };

  useEffect(() => {
    if (!modalDepuracion) return;

    // Bloquea el scroll de la página mientras el modal está abierto (igual que el modal de Detalle adicional).
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !depurando) setModalDepuracion(false);
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [modalDepuracion, depurando]);

  const handleDepurar = async () => {
    setDepurando(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.delete('/admin/respaldos/');
      setModalDepuracion(false);
      setSuccessMsg(res.data?.mensaje || 'Depuración completada.');
      await cargarRespaldos();
      window.dispatchEvent(new Event('auditoria:actualizar'));
    } catch (err: any) {
      const status = err.response?.status;
      if (status === 403) {
        setErrorMsg(
          err.response?.data?.detail ||
            err.response?.data?.error ||
            'Acceso denegado (403): verifica que tu sesión tenga permisos de administrador.'
        );
      } else {
        setErrorMsg(
          err.response?.data?.error ||
            'No se pudo realizar la depuración de respaldos.'
        );
      }
      setModalDepuracion(false);
    } finally {
      setDepurando(false);
    }
  };

  return (
    <div className="card border-0 shadow-sm rounded-3 bg-white h-100">
      <div className="card-body p-4 d-flex flex-column justify-content-between">
        <div>
          <div className="d-flex justify-content-between align-items-center mb-2">
            <div className="d-flex align-items-center gap-2">
              <span
                className="d-inline-flex align-items-center"
                style={{ color: '#0d9488' }}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <ellipse cx="12" cy="5" rx="9" ry="3" />
                  <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" />
                  <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
                </svg>
              </span>
              <h6 className="fw-bold mb-0 text-dark">
                Respaldos de Base de Datos (PostgreSQL / Neon)
              </h6>
            </div>

            <button
              type="button"
              className="btn btn-sm btn-success fw-semibold px-3 d-inline-flex align-items-center gap-2"
              onClick={handleEjecutarBackup}
              disabled={ejecutando}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
              </svg>
              <span>{ejecutando ? 'Registrando...' : 'Ejecutar Backup Ahora'}</span>
            </button>
          </div>

          <p className="text-muted small mb-3">
            Neon administra el respaldo de la base de datos en producción y este
            panel registra el historial de eventos en el sistema.
          </p>

          {errorMsg && (
            <div className="alert alert-danger py-2 px-3 small mb-3">{errorMsg}</div>
          )}
          {successMsg && (
            <div className="alert alert-success py-2 px-3 small mb-3">{successMsg}</div>
          )}

          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0 small">
              <thead
                className="table-light text-secondary"
                style={{ fontSize: '0.72rem', letterSpacing: '0.02em' }}
              >
                <tr>
                  <th>ID RESPALDO</th>
                  <th>FECHA / HORA</th>
                  <th>REFERENCIA RESPALDO</th>
                  <th>ESTADO</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr>
                    <td colSpan={4} className="text-center py-4 text-muted">
                      Cargando respaldos...
                    </td>
                  </tr>
                )}

                {!loading && respaldos.length === 0 && (
                  <tr>
                    <td colSpan={4} className="text-center py-4 text-muted">
                      No hay respaldos registrados.
                    </td>
                  </tr>
                )}

                {!loading &&
                  respaldos.map((r, idx) => (
                    <tr key={r.id_num ?? r.id ?? idx}>
                      <td className="fw-semibold" style={{ color: '#e11d48' }}>
                        {r.id}
                      </td>
                      <td className="text-dark">{r.fecha || 'N/A'}</td>
                      <td>
                        <code style={{ color: '#e11d48', fontSize: '0.8rem' }}>
                          {r.ruta || '—'}
                        </code>
                      </td>
                      <td>
                        <span className="badge bg-success fw-semibold">
                          {r.estado || 'Completado'}
                        </span>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>

        <div
          className="d-flex justify-content-between align-items-center border rounded-2 px-3 py-2 mt-3 small"
          style={{ backgroundColor: '#f8fafc' }}
        >
          <span
            className="d-inline-flex align-items-center gap-2"
            style={{ color: '#e11d48' }}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
              <path d="M10 11v6" />
              <path d="M14 11v6" />
            </svg>
            <span>Depuración de registros de respaldo antiguos (&gt; 5 años)</span>
          </span>
          <button
            type="button"
            className="btn btn-sm btn-outline-danger bg-white py-0 px-2"
            style={{ fontSize: '0.78rem' }}
            onClick={abrirModalDepuracion}
            disabled={depurando || modalDepuracion}
          >
            {depurando ? 'Depurando...' : 'Depurar'}
          </button>
        </div>
      </div>

      {modalDepuracion && (
        <div
          className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-3"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.5)', zIndex: 1050 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="titulo-modal-depuracion"
          onClick={cerrarModalDepuracion}
        >
          <div
            className="card border-0 shadow-lg rounded-3 bg-white w-100"
            style={{ maxWidth: '460px' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="card-header bg-white d-flex justify-content-between align-items-center py-3 px-4">
              <h6 id="titulo-modal-depuracion" className="fw-bold mb-0" style={{ color: '#e11d48' }}>
                Confirmar depuración de respaldos
              </h6>
            </div>

            <div className="card-body px-4 py-3 small">
              <p className="fw-semibold mb-2">Registros de respaldo actuales</p>
              <div className="table-responsive border rounded mb-3" style={{ maxHeight: 180, overflowY: 'auto' }}>
                <table className="table table-sm align-middle mb-0">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Fecha / Hora</th>
                      <th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {respaldos.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="text-muted text-center">Sin registros de respaldo.</td>
                      </tr>
                    ) : (
                      respaldos.map((r) => (
                        <tr key={r.id}>
                          <td>{r.id}</td>
                          <td>{r.fecha}</td>
                          <td>{r.estado}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {contandoCandidatos && (
                <p className="text-muted mb-0">Revisando registros con más de 5 años...</p>
              )}

              {!contandoCandidatos && candidatos === 0 && (
                <div className="alert alert-info py-2 px-3 mb-0">
                  No hay registros de respaldo con más de 5 años
                  {fechaCorte ? ` (anteriores al ${fechaCorte})` : ''}. No se eliminará nada.
                </div>
              )}

              {!contandoCandidatos && candidatos !== null && candidatos > 0 && (
                <>
                  <p className="mb-2">
                    ¿Seguro que deseas depurar los respaldos antiguos? Se eliminarán{' '}
                    <strong>{candidatos}</strong>{' '}
                    {candidatos === 1 ? 'registro' : 'registros'} con más de 5 años
                    {fechaCorte ? ` (anteriores al ${fechaCorte})` : ''}.
                  </p>
                  <div className="alert alert-warning py-2 px-3 mb-0">
                    Esta acción no se puede deshacer y quedará registrada en la bitácora.
                  </div>
                </>
              )}

              {!contandoCandidatos && candidatos === null && (
                <>
                  <p className="mb-2">
                    ¿Seguro que deseas depurar los registros de respaldo con más de 5 años?
                  </p>
                  <div className="alert alert-warning py-2 px-3 mb-0">
                    No se pudo calcular cuántos registros se eliminarán. Esta acción no se
                    puede deshacer y quedará registrada en la bitácora.
                  </div>
                </>
              )}
            </div>

            <div className="card-footer bg-white d-flex justify-content-end gap-2 py-3 px-4">
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                onClick={cerrarModalDepuracion}
                disabled={depurando}
              >
                Cancelar
              </button>
              <button
                type="button"
                className={`btn btn-sm fw-semibold ${candidatos === 0 ? 'btn-secondary' : 'btn-danger'}`}
                onClick={handleDepurar}
                disabled={depurando || contandoCandidatos || candidatos === 0}
                title={candidatos === 0 ? 'No hay respaldos con más de 5 años' : undefined}
              >
                {depurando ? 'Depurando...' : 'Sí, depurar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Respaldos;
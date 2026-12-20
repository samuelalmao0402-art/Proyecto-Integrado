import React, { useEffect, useState } from 'react';
import api from '../services/api';

interface UsuarioAdminItem {
  id: number;
  nombre: string;
  email: string;
  rol: string;
  estado: string;
  requiere_reset?: boolean;
}

interface TokenEmitidoInfo {
  usuarioLabel: string;
  token: string;
  minutosExpiracion: number;
  expiracion?: string;
}

const AREA_DEFECTO = 'Analisis Tributario';

export const UsuariosAdmin: React.FC = () => {
  const [usuarios, setUsuarios] = useState<UsuarioAdminItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [mostrarForm, setMostrarForm] = useState(false);

  const [nombre, setNombre] = useState('');
  const [email, setEmail] = useState('');
  const [saving, setSaving] = useState(false);

  const [usuarioReset, setUsuarioReset] = useState<UsuarioAdminItem | null>(null);
  const [resetting, setResetting] = useState(false);
  const [togglingId, setTogglingId] = useState<number | null>(null);

  const [tokenEmitido, setTokenEmitido] = useState<TokenEmitidoInfo | null>(null);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    if (!successMsg) return;
    const timer = setTimeout(() => {
      setSuccessMsg('');
    }, 3500);
    return () => clearTimeout(timer);
  }, [successMsg]);

  const cargarUsuarios = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.get<UsuarioAdminItem[]>('/admin/usuarios/');
      setUsuarios(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      setErrorMsg(
        err.response?.data?.error ||
          err.response?.data?.detail ||
          'Error al cargar la lista de usuarios.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    cargarUsuarios();
  }, []);

  // Seguridad: al copiar el token, se oculta de la pantalla a los 5 segundos
  // (evita que quede visible para terceros o en capturas de pantalla).
  const SEGUNDOS_OCULTAR_TOKEN = 5;
  const [segundosRestantes, setSegundosRestantes] = useState<number | null>(null);

  // Cuenta regresiva: baja 1 por segundo y al llegar a 0 oculta el token
  useEffect(() => {
    if (segundosRestantes === null) return;
    const id = window.setTimeout(() => {
      if (segundosRestantes <= 1) {
        setTokenEmitido(null);
        setCopiado(false);
        setSegundosRestantes(null);
      } else {
        setSegundosRestantes(segundosRestantes - 1);
      }
    }, 1000);
    return () => window.clearTimeout(id);
  }, [segundosRestantes]);

  const copiarToken = async (texto: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(true);
      setSegundosRestantes(SEGUNDOS_OCULTAR_TOKEN);
    } catch {
      setCopiado(false);
    }
  };

  const handleCrearUsuario = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg('');
    setSuccessMsg('');
    setTokenEmitido(null);
    setSegundosRestantes(null);
    setCopiado(false);

    const nombreLimpio = nombre.trim();
    const emailLimpio = email.trim().toLowerCase();

    try {
      const res = await api.post('/admin/usuarios/', {
        nombre: nombreLimpio,
        email: emailLimpio,
        rol: 'Corredor / Analista',
        area_analisis: AREA_DEFECTO,
      });

      setNombre('');
      setEmail('');
      setMostrarForm(false);

      const codigoGenerado = res.data?.codigo_corredor;
      const baseMsg = res.data?.mensaje || 'Usuario registrado exitosamente.';
      setSuccessMsg(
        codigoGenerado ? `${baseMsg} Código asignado: ${codigoGenerado}.` : baseMsg
      );

      if (res.data?.token_recuperacion) {
        setTokenEmitido({
          usuarioLabel: `${nombreLimpio} (${emailLimpio})`,
          token: res.data.token_recuperacion,
          minutosExpiracion: res.data?.minutos_expiracion || 15,
          expiracion: res.data?.expiracion,
        });
      }

      await cargarUsuarios();
      window.dispatchEvent(new Event('auditoria:actualizar'));
    } catch (err: any) {
      setErrorMsg(
        err.response?.data?.error ||
          err.response?.data?.detail ||
          'No se pudo crear el usuario.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmarResetClave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!usuarioReset) return;
    setResetting(true);
    setErrorMsg('');
    setSuccessMsg('');
    setTokenEmitido(null);
    setSegundosRestantes(null);
    setCopiado(false);

    try {
      const res = await api.put(`/admin/usuarios/${usuarioReset.id}/`);
      setSuccessMsg(
        res.data?.mensaje ||
          `Token de recuperación emitido para ${usuarioReset.nombre}.`
      );

      if (res.data?.token_recuperacion) {
        setTokenEmitido({
          usuarioLabel: `${usuarioReset.nombre} (${usuarioReset.email})`,
          token: res.data.token_recuperacion,
          minutosExpiracion: res.data?.minutos_expiracion || 15,
          expiracion: res.data?.expiracion,
        });
      }

      setUsuarioReset(null);
      await cargarUsuarios();
      window.dispatchEvent(new Event('auditoria:actualizar'));
    } catch (err: any) {
      setErrorMsg(
        err.response?.data?.error || 'No se pudo emitir el token de recuperación.'
      );
    } finally {
      setResetting(false);
    }
  };

  const handleToggleEstado = async (u: UsuarioAdminItem) => {
    setTogglingId(u.id);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.patch(`/admin/usuarios/${u.id}/`);
      setSuccessMsg(
        res.data?.mensaje ||
          `Estado de ${u.nombre} actualizado a ${res.data?.estado || 'Inactivo'}.`
      );
      await cargarUsuarios();
      window.dispatchEvent(new Event('auditoria:actualizar'));
    } catch (err: any) {
      setErrorMsg(
        err.response?.data?.error ||
          err.response?.data?.detail ||
          'No se pudo actualizar el estado de la cuenta.'
      );
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <div className="card border-0 shadow-sm rounded-3 bg-white h-100">
      <div className="card-body p-4">
        <div className="d-flex justify-content-between align-items-center mb-3">
          <div className="d-flex align-items-center gap-2">
            <span className="d-inline-flex align-items-center" style={{ color: '#2563eb' }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                <path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z" />
              </svg>
            </span>
            <h6 className="fw-bold mb-0 text-dark">
              Gestión de Usuarios y Roles (RBAC)
            </h6>
          </div>

          <button
            type="button"
            className="btn btn-sm fw-semibold text-white px-3 d-inline-flex align-items-center gap-2"
            style={{ backgroundColor: '#f97316', borderColor: '#f97316' }}
            onClick={() => {
              setMostrarForm((prev) => !prev);
              setUsuarioReset(null);
              setSuccessMsg('');
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <line x1="19" y1="8" x2="19" y2="14" />
              <line x1="22" y1="11" x2="16" y2="11" />
            </svg>
            <span>{mostrarForm ? 'Cerrar' : 'Nuevo Usuario'}</span>
          </button>
        </div>

        {errorMsg && (
          <div className="alert alert-danger py-2 px-3 small mb-3">{errorMsg}</div>
        )}
        {successMsg && (
          <div className="alert alert-success py-2 px-3 small mb-3">{successMsg}</div>
        )}

        {tokenEmitido && (
          <div className="alert alert-info py-2 px-3 small mb-3">
            <div className="d-flex justify-content-between align-items-start gap-2">
              <div>
                <div className="fw-semibold">
                  Token de activación / recuperación para {tokenEmitido.usuarioLabel}
                </div>
                <div className="text-muted" style={{ fontSize: '0.78rem' }}>
                  Vigente por {tokenEmitido.minutosExpiracion} minutos (uso único). El usuario debe definir su contraseña antes de iniciar sesión.
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-outline-dark py-0 px-2"
                onClick={() => copiarToken(tokenEmitido.token)}
              >
                {copiado ? `Copiado (se oculta en ${segundosRestantes ?? SEGUNDOS_OCULTAR_TOKEN}s)` : 'Copiar'}
              </button>
            </div>
            <div className="mt-2 p-2 bg-white border rounded text-break font-monospace" style={{ fontSize: '0.78rem' }}>
              {tokenEmitido.token}
            </div>
          </div>
        )}

        {mostrarForm && (
          <form onSubmit={handleCrearUsuario} className="border rounded-3 p-3 bg-light mb-3">
            <div className="fw-semibold small mb-2">
              Nuevo Corredor / Analista (se emitirá token de 15 min para definir clave)
            </div>
            <div className="row g-2">
              <div className="col-md-6">
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="Nombre completo"
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  required
                />
              </div>
              <div className="col-md-6">
                <input
                  type="email"
                  className="form-control form-control-sm"
                  placeholder="correo@nuamx.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div className="col-md-6">
                <input
                  type="text"
                  className="form-control form-control-sm text-muted"
                  style={{ backgroundColor: '#e9ecef' }}
                  value="Código: Generación automática"
                  readOnly
                  disabled
                  tabIndex={-1}
                  aria-label="Código de corredor automático"
                />
              </div>
              <div className="col-md-6">
                <input
                  type="text"
                  className="form-control form-control-sm text-muted"
                  style={{ backgroundColor: '#e9ecef' }}
                  value={`Área: ${AREA_DEFECTO}`}
                  readOnly
                  disabled
                  tabIndex={-1}
                  aria-label="Área de análisis por defecto"
                />
              </div>
              <div className="col-12 text-end">
                <button
                  type="submit"
                  className="btn btn-sm btn-dark px-4"
                  disabled={saving}
                >
                  {saving ? 'Creando...' : 'Crear Usuario'}
                </button>
              </div>
            </div>
          </form>
        )}

        {usuarioReset && (
          <form
            onSubmit={handleConfirmarResetClave}
            className="border border-warning rounded-3 p-3 bg-light mb-3"
          >
            <div className="fw-semibold small mb-2">
              Emitir token de recuperación (15 min) para:{' '}
              <span className="text-dark">{usuarioReset.nombre}</span> ({usuarioReset.email})
            </div>
            <div className="d-flex gap-2">
              <button
                type="submit"
                className="btn btn-sm btn-warning fw-semibold text-dark"
                disabled={resetting}
              >
                {resetting ? 'Emitiendo token...' : 'Confirmar y generar token'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                onClick={() => setUsuarioReset(null)}
              >
                Cancelar
              </button>
            </div>
          </form>
        )}

        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0 small">
            <thead
              className="table-light text-secondary"
              style={{ fontSize: '0.72rem', letterSpacing: '0.02em' }}
            >
              <tr>
                <th>USUARIO / CORREO</th>
                <th>ROL ASIGNADO</th>
                <th>ESTADO</th>
                <th className="text-end">ACCIONES</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={4} className="text-center py-4 text-muted">
                    Cargando usuarios...
                  </td>
                </tr>
              )}

              {!loading && usuarios.length === 0 && (
                <tr>
                  <td colSpan={4} className="text-center py-4 text-muted">
                    Sin usuarios registrados.
                  </td>
                </tr>
              )}

              {!loading &&
                usuarios.map((u) => {
                  const esAdminRow = u.rol.toLowerCase().includes('admin');
                  const estaActivo = u.estado.toLowerCase() === 'activo';
                  const estaCambiando = togglingId === u.id;
                  return (
                    <tr key={u.id}>
                      <td>
                        <div className="d-flex align-items-center gap-2 flex-wrap">
                          <span className="fw-semibold text-dark">{u.nombre}</span>
                          {u.requiere_reset && (
                            <span className="badge bg-warning text-dark fw-semibold">
                              Pendiente clave
                            </span>
                          )}
                        </div>
                        <div className="text-muted" style={{ fontSize: '0.78rem' }}>
                          {u.email}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`badge fw-semibold ${
                            esAdminRow ? 'bg-dark text-white' : 'bg-primary'
                          }`}
                        >
                          {u.rol}
                        </span>
                      </td>
                      <td>
                        <span
                          className={`badge fw-semibold ${
                            estaActivo ? 'bg-success' : 'bg-danger'
                          }`}
                        >
                          {u.estado}
                        </span>
                      </td>
                      <td className="text-end">
                        {!esAdminRow && (
                          <div className="d-inline-flex gap-1">
                            <button
                              type="button"
                              className={`btn btn-sm py-1 px-2 ${
                                estaActivo
                                  ? 'btn-outline-danger bg-white'
                                  : 'btn-outline-success bg-white'
                              }`}
                              style={{ fontSize: '0.76rem' }}
                              disabled={estaCambiando}
                              onClick={() => handleToggleEstado(u)}
                            >
                              {estaCambiando
                                ? 'Actualizando...'
                                : estaActivo
                                ? 'Desactivar'
                                : 'Activar'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary bg-white text-dark py-1 px-2"
                              style={{ fontSize: '0.76rem' }}
                              onClick={() => {
                                setUsuarioReset(u);
                                setMostrarForm(false);
                                setSuccessMsg('');
                              }}
                            >
                              Reset Clave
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
      </div>
    </div>
  );
};

export default UsuariosAdmin;

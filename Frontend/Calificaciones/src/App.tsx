import { useEffect, useState } from 'react';
import Login from './Components/login';
import Recuperar from './Components/recuperar';
import ConfirmarPassword from './Components/confirmarPassword';
import UsuariosAdmin from './Components/usuariosAdmin';
import Bitacora from './Components/bitacora';
import Respaldos from './Components/respaldos';
import Estadistica from './Components/estadistica';
import Calificaciones from './Components/calificaciones';
import CargaMasiva from './Components/cargaMasiva';
import CalificacionesDetalle from './Components/calificacionesDetalle';
import api, { EVENTO_SESION_EXPIRADA } from './services/api';
import type { UsuarioInfo } from './type';

type VistaActiva =
  | 'login'
  | 'recuperar'
  | 'confirmar_password'
  | 'consola_admin'
  | 'dashboard'
  | 'calificaciones'
  | 'carga_masiva';

interface NavbarSuperiorProps {
  usuario: UsuarioInfo;
  onLogout: () => void;
}

function getUserCookie(): UsuarioInfo | null {
  if (typeof document === 'undefined') return null;
  const target = 'nuam_user=';
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(target)) {
      try {
        const raw = decodeURIComponent(trimmed.slice(target.length));
        return JSON.parse(raw) as UsuarioInfo;
      } catch {
        return null;
      }
    }
  }
  return null;
}

function clearUserCookie(): void {
  if (typeof document === 'undefined') return;
  document.cookie = 'nuam_user=; path=/; max-age=0; SameSite=Lax';
}
 
function normalizarRuta(path: string): string {
  const sinApi = path.replace(/^\/api(?=\/|$)/, '');
  return sinApi.replace(/\/+$/, '') || '/';
}

function esRutaAdmin(path: string): boolean {
  const ruta = normalizarRuta(path);
  return ruta === '/admin' || ruta.startsWith('/admin/');
}

function esRutaCorredor(path: string): boolean {
  const ruta = normalizarRuta(path);
  return (
    ruta === '/calificaciones' ||
    ruta.startsWith('/calificaciones/') ||
    ruta === '/carga_masiva' ||
    ruta.startsWith('/carga_masiva/')
  );
}

// Rutas que la app reconoce: la raíz y las protegidas por rol.
// Cualquier otra (ej: /hola) se considera inexistente y se limpia a "/".
function esRutaConocida(path: string): boolean {
  const ruta = normalizarRuta(path);
  return ruta === '/' || esRutaAdmin(path) || esRutaCorredor(path);
}

function IconoCredencialAmarilla() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <rect
        x="3"
        y="4"
        width="18"
        height="16"
        rx="2.5"
        fill="#facc15"
        stroke="#eab308"
        strokeWidth="1.5"
      />
      <circle cx="9" cy="11" r="2.2" fill="#071626" />
      <path
        d="M5.8 17c.7-1.6 1.9-2.4 3.2-2.4s2.5.8 3.2 2.4"
        stroke="#071626"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <line
        x1="14"
        y1="10"
        x2="18.2"
        y2="10"
        stroke="#071626"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <line
        x1="14"
        y1="14"
        x2="17"
        y2="14"
        stroke="#071626"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconoEscudoAdmin() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path
        d="M12 3l7 3v5c0 4.8-3 8.8-7 10-4-1.2-7-5.2-7-10V6l7-3z"
        fill="#0ea5e9"
        stroke="#38bdf8"
        strokeWidth="1.5"
      />
      <polyline
        points="9 12 11 14 15.2 9.8"
        stroke="#ffffff"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconoCandado() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z" />
    </svg>
  );
}

function IconoCerrarSesion() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}

function NavbarSuperior({ usuario, onLogout }: NavbarSuperiorProps) {
  const codigoCorredor = usuario.codigo_corredor?.trim();

  return (
    <nav
      className="navbar navbar-dark px-4 py-2 d-flex justify-content-between align-items-center"
      style={{
        backgroundColor: '#071626',
        borderBottom: '2px solid #f97316',
        boxShadow: '0 2px 6px rgba(0, 0, 0, 0.25)',
      }}
    >
      <div className="d-flex align-items-center gap-3">
        <span
          className="text-white d-inline-flex align-items-center justify-content-center"
          style={{
            backgroundColor: '#f97316',
            fontSize: '1.35rem',
            fontWeight: 900,
            padding: '0.52rem 1.15rem',
            borderRadius: '8px',
            letterSpacing: '0.6px',
            lineHeight: 1,
          }}
        >
          NUAM
        </span>
        <span
          className="text-white fw-bold"
          style={{ fontSize: '1.05rem', letterSpacing: '0.1px' }}
        >
          {usuario.es_admin
            ? 'Consola de Administración, Seguridad RBAC y Auditoría'
            : 'Mantenedor Tributario'}
        </span>
      </div>

      <div className="d-flex align-items-center gap-3 small text-white">
        {usuario.es_admin ? (
          <>
            <span
              className="d-inline-flex align-items-center gap-2 text-white"
              style={{ fontSize: '0.92rem' }}
            >
              <IconoEscudoAdmin />
              <span>
                Rol: <strong>Administrador Global</strong>
              </span>
            </span>
            <span className="text-white-50 d-none d-md-inline">
              {usuario.nombre}
            </span>
          </>
        ) : (
          <>
            <span
              className="d-none d-md-inline-flex align-items-center gap-2 text-white"
              style={{ fontSize: '0.92rem' }}
            >
              <IconoCredencialAmarilla />
              <span>
                Rol: <strong>Corredor / Analista</strong>
                {codigoCorredor ? ` (${codigoCorredor})` : ''} {usuario.nombre}
              </span>
            </span>
            <span
              className="fw-semibold px-2 py-1 d-none d-sm-inline-flex align-items-center gap-1"
              style={{
                backgroundColor: '#157347',
                color: '#ffffff',
                fontSize: '0.78rem',
                borderRadius: '5px',
              }}
            >
              <IconoCandado />
              <span>Owner Isolation Activo</span>
            </span>
          </>
        )}

        <button
          type="button"
          className="btn btn-sm btn-outline-light d-inline-flex align-items-center gap-2 px-3 py-1 fw-medium"
          style={{ borderRadius: '6px' }}
          onClick={onLogout}
        >
          <IconoCerrarSesion />
          <span>Cerrar Sesión</span>
        </button>
      </div>
    </nav>
  );
}

export function App() {
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );
  const [usuario, setUsuario] = useState<UsuarioInfo | null>(() => getUserCookie());
  const [vista, setVista] = useState<VistaActiva>(() => {
    const u = getUserCookie();
    if (!u) return 'login';
    return u.es_admin ? 'consola_admin' : 'dashboard';
  });
  const [sinAccesoRuta, setSinAccesoRuta] = useState<boolean>(false);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [avisoSesion, setAvisoSesion] = useState('');

  // Si el backend informa que la sesión expiró, volvemos al login en vez de dejar la pantalla colgada
  useEffect(() => {
    const onSesionExpirada = () => {
      clearUserCookie();
      setUsuario(null);
      setSinAccesoRuta(false);
      setVista('login');
      setAvisoSesion('Tu sesión expiró. Inicia sesión nuevamente.');
    };
    window.addEventListener(EVENTO_SESION_EXPIRADA, onSesionExpirada);
    return () => window.removeEventListener(EVENTO_SESION_EXPIRADA, onSesionExpirada);
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setPathname(window.location.pathname);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Rutas que no existen (ej: /hola) se limpian a "/" sin dejar rastro en el historial.
  // Las rutas de admin y corredor se mantienen para que el control 403 siga funcionando.
  useEffect(() => {
    if (!esRutaConocida(window.location.pathname)) {
      window.history.replaceState(null, '', '/');
      setPathname('/');
    }
  }, []);

  useEffect(() => {
    if (!usuario) {
      setSinAccesoRuta(false);
      return;
    }

    if (!usuario.es_admin && esRutaAdmin(pathname)) {
      setSinAccesoRuta(true);
      return;
    }

    if (usuario.es_admin && esRutaCorredor(pathname)) {
      setSinAccesoRuta(true);
      return;
    }

    setSinAccesoRuta(false);
  }, [pathname, usuario]);

  const refrescarTodo = () => {
    setRefreshTrigger((prev) => prev + 1);
  };

  const handleLogout = async () => {
    try {
      await api.post('/logout/');
    } catch {
      // Si la sesión ya expiró en el backend, igual limpiamos la cookie de UI
    } finally {
      clearUserCookie();
      setUsuario(null);
      setSinAccesoRuta(false);
      setVista('login');
    }
  };

  if (vista === 'recuperar') {
    return (
      <Recuperar
        onBackToLogin={() => setVista('login')}
        onGoConfirmarPassword={() => setVista('confirmar_password')}
      />
    );
  }

  if (vista === 'confirmar_password') {
    return (
      <ConfirmarPassword
        onBackToLogin={() => setVista('login')}
        onBackToSolicitar={() => setVista('recuperar')}
      />
    );
  }

  if (!usuario || vista === 'login') {
    return (
      <Login
        aviso={avisoSesion}
        onLoginSuccess={(userData) => {
          setAvisoSesion('');
          setUsuario(userData);
          setSinAccesoRuta(false);
          setVista(userData.es_admin ? 'consola_admin' : 'dashboard');
        }}
        onGoRecuperar={() => setVista('recuperar')}
      />
    );
  }

  if (sinAccesoRuta) {
    return (
      <div
        className="min-vh-100 d-flex flex-column"
        style={{ backgroundColor: '#f4f6f9' }}
      >
        <NavbarSuperior usuario={usuario} onLogout={handleLogout} />

        <main className="container d-flex justify-content-center align-items-center flex-grow-1 p-4">
          <div
            className="card border-0 shadow-sm rounded-3 p-4 text-center w-100"
            style={{ maxWidth: '460px' }}
          >
            <span
              className="badge text-white fw-bold px-3 py-2 mb-2 mx-auto"
              style={{ backgroundColor: '#f97316', fontSize: '0.75rem' }}
            >
              NUAM · 403
            </span>
            <h5 className="fw-bold text-dark mb-2">Acceso denegado</h5>
            <p className="text-muted small mb-0">
              Usted no tiene acceso a este módulo.
            </p>
          </div>
        </main>
      </div>
    );
  }

  if (usuario.es_admin) {
    return (
      <div className="min-vh-100 bg-light d-flex flex-column">
        <NavbarSuperior usuario={usuario} onLogout={handleLogout} />

        <main className="container-fluid px-4 py-4 flex-grow-1 d-flex flex-column gap-4">
          <div className="row g-4">
            <div className="col-xl-6">
              <UsuariosAdmin />
            </div>
            <div className="col-xl-6">
              <Respaldos />
            </div>
          </div>

          <div>
            <Bitacora />
          </div>
        </main>
      </div>
    );
  }

  return (
    <div
      className="min-vh-100 d-flex flex-column"
      style={{ backgroundColor: '#f4f6f9' }}
    >
      <NavbarSuperior usuario={usuario} onLogout={handleLogout} />

      <main className="container-fluid px-4 py-4 flex-grow-1">
        <Estadistica refreshTrigger={refreshTrigger} />

        <div className="row g-3 mt-1">
          <div className="col-lg-5 col-xl-4 d-flex flex-column gap-3">
            <Calificaciones onRegistroExitoso={refrescarTodo} />
            <CargaMasiva onCargaExitosa={refrescarTodo} />
          </div>

          <div className="col-lg-7 col-xl-8">
            <CalificacionesDetalle
              refreshTrigger={refreshTrigger}
              onCambioRegistro={refrescarTodo}
            />
          </div>
        </div>
      </main>
    </div>
  );
}

export default App;

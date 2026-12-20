import React, { useState } from 'react';
import api from '../services/api';
import type { LoginResponse, UsuarioInfo } from '../type';

const MAX_EMAIL_LENGTH = 100;
const MAX_PASSWORD_LENGTH = 128;

// La cookie de UI dura lo mismo que la sesión del backend (Admin 6 h, Corredor 8 h).
// Antes duraba 30 min fijos y se desincronizaba de la sesión real.
function setUserCookie(usuario: UsuarioInfo, segundos?: number) {
  const value = encodeURIComponent(JSON.stringify(usuario));
  const maxAge = segundos ?? (usuario.es_admin ? 6 * 3600 : 8 * 3600);
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `nuam_user=${value}; path=/; max-age=${maxAge}; SameSite=Strict${secure}`;
}

interface LoginProps {
  aviso?: string;
  onLoginSuccess?: (usuario: UsuarioInfo) => void;
  onGoRecuperar?: () => void;
}

export const Login: React.FC<LoginProps> = ({ aviso, onLoginSuccess, onGoRecuperar }) => {
  const [emailInst, setEmailInst] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg('');

    const correoLimpio = emailInst.trim();
    if (!correoLimpio) {
      setErrorMsg('Ingresa tu correo institucional.');
      return;
    }
    if (correoLimpio.length > MAX_EMAIL_LENGTH) {
      setErrorMsg(`El correo institucional no puede superar los ${MAX_EMAIL_LENGTH} caracteres.`);
      return;
    }
    if (password.length > MAX_PASSWORD_LENGTH) {
      setErrorMsg(`La contraseña no puede superar los ${MAX_PASSWORD_LENGTH} caracteres.`);
      return;
    }

    setLoading(true);

    try {
      const response = await api.post<LoginResponse>(
        '/login/',
        {
          email_inst: correoLimpio,
          password,
        },
        {
          withCredentials: true, // Asegura que Django establezca la cookie de sesiónid y csrftoken
        }
      );

      const usuario = response.data.usuario;
      setUserCookie(usuario, response.data.expira_en_segundos);

      if (onLoginSuccess) {
        onLoginSuccess(usuario);
      } else {
        window.location.href = '/dashboard';
      }
    } catch (err: any) {
      if (err.response) {
        const status = err.response.status;
        const data = err.response.data;

        if (status === 401 || status === 403) {
          setErrorMsg(data?.error || data?.detail || 'Credenciales inválidas o sesión rechazada.');
        } else if (status === 400) {
          if (typeof data === 'string') {
            setErrorMsg(data);
          } else if (data?.error) {
            setErrorMsg(Array.isArray(data.error) ? data.error[0] : data.error);
          } else {
            setErrorMsg('Revisa el correo institucional y la contraseña ingresados.');
          }
        } else {
          setErrorMsg('Error en el servidor. Inténtalo nuevamente.');
        }
      } else {
        setErrorMsg('No se pudo conectar con el backend en http://127.0.0.1:8000.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="w-100 min-vh-100 d-flex justify-content-center align-items-center p-3"
      style={{ backgroundColor: '#10243e' }}
    >
      <div
        className="card border-0 shadow-lg rounded-3 px-4 py-4 w-100"
        style={{ maxWidth: '410px' }}
      >
        <div className="text-center mb-4">
          <span
            className="badge text-white fw-bold px-3 py-2 mb-2"
            style={{ backgroundColor: '#f97316', letterSpacing: '0.5px', fontSize: '0.75rem' }}
          >
            NUAM
          </span>
          <h5 className="fw-bold text-dark mb-1">
            Mantenedor de Calificaciones Tributarias
          </h5>
          <p className="text-muted small mb-0">
            Mercado Regional Integrado: Chile · Perú · Colombia
          </p>
        </div>

        {aviso && !errorMsg && (
          <div className="alert alert-warning py-2 px-3 small mb-3" role="status">
            {aviso}
          </div>
        )}

        {errorMsg && (
          <div className="alert alert-danger py-2 px-3 small mb-3" role="alert">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="mb-3">
            <label className="form-label small fw-semibold text-secondary mb-1">
              Correo Institucional
            </label>
            <div className="input-group">
              <span className="input-group-text bg-light text-muted">✉</span>
              <input
                type="email"
                className="form-control bg-light"
                placeholder="usuario@nuam.com"
                value={emailInst}
                onChange={(e) => setEmailInst(e.target.value)}
                maxLength={MAX_EMAIL_LENGTH}
                required
                autoComplete="username"
              />
            </div>
          </div>

          <div className="mb-2">
            <label className="form-label small fw-semibold text-secondary mb-1">
              Contraseña
            </label>
            <div className="input-group">
              <span className="input-group-text bg-light text-muted">🔒</span>
              <input
                type="password"
                className="form-control bg-light"
                placeholder="••••••••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                maxLength={MAX_PASSWORD_LENGTH}
                required
                autoComplete="current-password"
              />
            </div>
          </div>

          <div className="d-flex justify-content-end mb-4">
            {onGoRecuperar ? (
              <button
                type="button"
                className="btn btn-link btn-sm text-decoration-none p-0 fw-semibold"
                style={{ color: '#f97316', fontSize: '0.8rem' }}
                onClick={onGoRecuperar}
              >
                ¿Olvidó su contraseña?
              </button>
            ) : (
              <a
                href="/solicitar_recuperacion/"
                className="text-decoration-none fw-semibold"
                style={{ color: '#f97316', fontSize: '0.8rem' }}
              >
                ¿Olvidó su contraseña?
              </a>
            )}
          </div>

          <button
            type="submit"
            className="btn w-100 text-white fw-semibold py-2"
            style={{ backgroundColor: '#f97316', borderColor: '#f97316' }}
            disabled={loading}
          >
            {loading ? 'Iniciando sesión...' : 'Iniciar sesión'}
          </button>
        </form>
      </div>
    </div>
  );
};

export default Login;

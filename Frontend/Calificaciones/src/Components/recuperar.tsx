import React, { useState } from 'react';
import api from '../services/api';

interface RecuperarProps {
  onBackToLogin?: () => void;
  onGoConfirmarPassword?: () => void;
}

export const Recuperar: React.FC<RecuperarProps> = ({
  onBackToLogin,
  onGoConfirmarPassword,
}) => {
  const [modo, setModo] = useState<'solicitar' | 'confirmar'>('solicitar');

  // Estado para solicitar recuperación
  const [email, setEmail] = useState('');
  const [mensajeOk, setMensajeOk] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [loading, setLoading] = useState(false);

  // Estado para confirmar contraseña con token (15 min)
  const [token, setToken] = useState('');
  const [nuevaPassword, setNuevaPassword] = useState('');
  const [confirmarPassword, setConfirmarPassword] = useState('');
  const [mensajeConfirmar, setMensajeConfirmar] = useState('');
  const [errorConfirmar, setErrorConfirmar] = useState('');
  const [confirmando, setConfirmando] = useState(false);

  const limpiarMensajes = () => {
    setMensajeOk('');
    setErrorMsg('');
    setMensajeConfirmar('');
    setErrorConfirmar('');
  };

  const handleSubmitSolicitud = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    limpiarMensajes();
    setLoading(true);

    try {
      const response = await api.post('/solicitar_recuperacion/', {
        email: email.trim(),
        email_inst: email.trim(),
      });

      setMensajeOk(
        response.data?.mensaje ||
          'Si el correo está registrado en NUAM, la solicitud fue enviada al Administrador. Una vez que cuentes con tu token (vigente 15 minutos), define tu nueva contraseña.'
      );
      setEmail('');
      window.dispatchEvent(new Event('auditoria:actualizar'));
    } catch (err: any) {
      if (err.response) {
        const status = err.response.status;
        const data = err.response.data;

        if (status === 403) {
          setErrorMsg(
            data?.error ||
              'Las cuentas de Administrador no pueden solicitar restablecimiento por este medio. Contacte a Soporte de TI NUAM.'
          );
        } else if (status === 400) {
          setErrorMsg(data?.error || 'Por favor, ingresa tu correo institucional.');
        } else {
          setErrorMsg('No se pudo procesar la solicitud. Inténtalo más tarde.');
        }
      } else {
        setErrorMsg('No se pudo conectar con el backend en http://127.0.0.1:8000.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitConfirmacion = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    limpiarMensajes();

    const tokenLimpio = token.trim();
    if (!tokenLimpio) {
      setErrorConfirmar('Debes ingresar el token de recuperación.');
      return;
    }

    if (nuevaPassword.length < 12) {
      setErrorConfirmar('La nueva contraseña debe tener al menos 12 caracteres.');
      return;
    }

    if (nuevaPassword !== confirmarPassword) {
      setErrorConfirmar('La nueva contraseña y su confirmación no coinciden.');
      return;
    }

    setConfirmando(true);
    try {
      const res = await api.post('/confirmar_password/', {
        token: tokenLimpio,
        nueva_password: nuevaPassword,
        confirmar_password: confirmarPassword,
      });

      setMensajeConfirmar(
        res.data?.mensaje ||
          'Contraseña actualizada correctamente. Ya puedes iniciar sesión.'
      );
      setToken('');
      setNuevaPassword('');
      setConfirmarPassword('');
    } catch (err: any) {
      if (err.response) {
        const data = err.response.data;
        setErrorConfirmar(
          data?.error ||
            data?.detail ||
            'No se pudo confirmar la contraseña con el token.'
        );
      } else {
        setErrorConfirmar('No se pudo conectar con el backend en http://127.0.0.1:8000.');
      }
    } finally {
      setConfirmando(false);
    }
  };

  return (
    <div className="container d-flex justify-content-center align-items-center min-vh-100">
      <div className="card shadow p-4" style={{ maxWidth: '460px', width: '100%' }}>
        {modo === 'solicitar' ? (
          <>
            <div className="text-center mb-4">
              <h4 className="fw-bold mb-1">Recuperar Contraseña</h4>
              <p className="text-muted small mb-0">
                Ingresa tu correo institucional para notificar al Administrador
              </p>
            </div>

            {mensajeOk && (
              <div className="alert alert-success py-2 small" role="alert">
                {mensajeOk}
              </div>
            )}

            {errorMsg && (
              <div className="alert alert-danger py-2 small" role="alert">
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleSubmitSolicitud}>
              <div className="mb-3">
                <label className="form-label fw-semibold">Correo Institucional</label>
                <input
                  type="email"
                  className="form-control"
                  placeholder="corredor@nuam.cl"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                />
              </div>

              <button
                type="submit"
                className="btn btn-primary w-100 fw-semibold"
                disabled={loading}
              >
                {loading ? 'Enviando solicitud...' : 'Solicitar restablecimiento'}
              </button>
            </form>

            <div className="text-center mt-3">
              <button
                type="button"
                className="btn btn-outline-secondary btn-sm w-100 fw-semibold"
                onClick={() => {
                  limpiarMensajes();
                  if (onGoConfirmarPassword) {
                    onGoConfirmarPassword();
                  } else {
                    setModo('confirmar');
                  }
                }}
              >
                Ya tengo un token / Definir contraseña
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="text-center mb-4">
              <h4 className="fw-bold mb-1">Confirmar Contraseña con Token</h4>
              <p className="text-muted small mb-0">
                El token tiene vigencia de 15 minutos y es de un solo uso
              </p>
            </div>

            {mensajeConfirmar && (
              <div className="alert alert-success py-2 small" role="alert">
                {mensajeConfirmar}
              </div>
            )}

            {errorConfirmar && (
              <div className="alert alert-danger py-2 small" role="alert">
                {errorConfirmar}
              </div>
            )}

            <form onSubmit={handleSubmitConfirmacion}>
              <div className="mb-3">
                <label className="form-label fw-semibold">Token de recuperación</label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="Pega tu token aquí"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  required
                />
              </div>

              <div className="mb-3">
                <label className="form-label fw-semibold">Nueva contraseña</label>
                <input
                  type="password"
                  className="form-control"
                  placeholder="Mínimo 12 caracteres"
                  value={nuevaPassword}
                  onChange={(e) => setNuevaPassword(e.target.value)}
                  required
                  autoComplete="new-password"
                />
                <small className="text-muted d-block mt-1">
                  Mínimo 12 caracteres. No puede contener partes de tu nombre/apellido ni tu usuario de correo.
                </small>
              </div>

              <div className="mb-3">
                <label className="form-label fw-semibold">Confirmar nueva contraseña</label>
                <input
                  type="password"
                  className="form-control"
                  placeholder="Repite tu nueva contraseña"
                  value={confirmarPassword}
                  onChange={(e) => setConfirmarPassword(e.target.value)}
                  required
                  autoComplete="new-password"
                />
              </div>

              <button
                type="submit"
                className="btn btn-primary w-100 fw-semibold"
                disabled={confirmando}
              >
                {confirmando ? 'Guardando contraseña...' : 'Guardar nueva contraseña'}
              </button>
            </form>

            <div className="text-center mt-3">
              <button
                type="button"
                className="btn btn-link btn-sm text-decoration-none text-muted p-0"
                onClick={() => {
                  limpiarMensajes();
                  setModo('solicitar');
                }}
              >
                Volver a solicitar recuperación
              </button>
            </div>
          </>
        )}

        <div className="text-center mt-3 pt-2 border-top">
          {onBackToLogin ? (
            <button
              type="button"
              className="btn btn-link btn-sm text-decoration-none text-muted p-0"
              onClick={onBackToLogin}
            >
              Volver al inicio de sesión
            </button>
          ) : (
            <a href="/login" className="text-decoration-none small text-muted">
              Volver al inicio de sesión
            </a>
          )}
        </div>
      </div>
    </div>
  );
};

export default Recuperar;
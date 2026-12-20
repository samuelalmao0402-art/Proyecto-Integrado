import React, { useState } from 'react';
import api from '../services/api';
import type { ConfirmarPasswordPayload } from '../type';

interface ConfirmarPasswordProps {
    tokenInicial?: string;
    onExito?: () => void;
    onBackToLogin?: () => void;
    onBackToSolicitar?: () => void;
    }

    export const ConfirmarPassword: React.FC<ConfirmarPasswordProps> = ({
    tokenInicial = '',
    onExito,
    onBackToLogin,
    onBackToSolicitar,
    }) => {
    const [token, setToken] = useState(tokenInicial);
    const [nuevaPassword, setNuevaPassword] = useState('');
    const [confirmarPassword, setConfirmarPassword] = useState('');
    const [mensajeOk, setMensajeOk] = useState('');
    const [errorMsg, setErrorMsg] = useState('');
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setMensajeOk('');
        setErrorMsg('');

        const tokenLimpio = token.trim();
        if (!tokenLimpio) {
        setErrorMsg('Debes ingresar el token de recuperación.');
        return;
        }

        if (nuevaPassword.length < 12) {
        setErrorMsg('La nueva contraseña debe tener al menos 12 caracteres.');
        return;
        }

        if (nuevaPassword !== confirmarPassword) {
        setErrorMsg('La nueva contraseña y su confirmación no coinciden.');
        return;
        }

        const payload: ConfirmarPasswordPayload = {
        token: tokenLimpio,
        nueva_password: nuevaPassword,
        confirmar_password: confirmarPassword,
        };

        setLoading(true);
        try {
        const res = await api.post('/confirmar_password/', payload);

        setMensajeOk(
            res.data?.mensaje ||
            'Contraseña actualizada correctamente. Ya puedes iniciar sesión.'
        );
        setToken('');
        setNuevaPassword('');
        setConfirmarPassword('');

        if (onExito) {
            onExito();
        }
        } catch (err: any) {
        if (err.response) {
            const data = err.response.data;
            setErrorMsg(
            data?.error ||
                data?.detail ||
                'No se pudo confirmar la contraseña con el token.'
            );
        } else {
            setErrorMsg('No se pudo conectar con el backend en http://127.0.0.1:8000.');
        }
        } finally {
        setLoading(false);
        }
    };

    return (
        <div className="container d-flex justify-content-center align-items-center min-vh-100">
        <div className="card shadow p-4" style={{ maxWidth: '460px', width: '100%' }}>
            <div className="text-center mb-4">
            <h4 className="fw-bold mb-1">Confirmar Contraseña</h4>
            <p className="text-muted small mb-0">
                Ingresa tu token (vigente 15 minutos) y define tu nueva contraseña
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

            <form onSubmit={handleSubmit}>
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
                disabled={loading}
            >
                {loading ? 'Guardando contraseña...' : 'Guardar contraseña'}
            </button>
            </form>

            <div className="d-flex justify-content-between mt-3 pt-2 border-top small">
            {onBackToSolicitar && (
                <button
                type="button"
                className="btn btn-link btn-sm text-decoration-none text-muted p-0"
                onClick={onBackToSolicitar}
                >
                Solicitar recuperación
                </button>
            )}

            {onBackToLogin ? (
                <button
                type="button"
                className="btn btn-link btn-sm text-decoration-none text-muted p-0 ms-auto"
                onClick={onBackToLogin}
                >
                Volver al inicio de sesión
                </button>
            ) : (
                <a href="/login" className="text-decoration-none text-muted ms-auto">
                Volver al inicio de sesión
                </a>
            )}
            </div>
        </div>
        </div>
    );
};

export default ConfirmarPassword;
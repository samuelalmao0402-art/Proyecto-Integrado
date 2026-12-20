import React, { useState } from 'react';
import api, { clearAuthCookies } from '../services/api';

interface LogoutProps {
  onSuccess?: () => void;
}

export const Logout: React.FC<LogoutProps> = ({ onSuccess }) => {
  const [loading, setLoading] = useState(false);

  const handleLogout = async () => {
    setLoading(true);
    try {
      await api.post('/logout/');
    } catch {
      // Si la sesión expiró en el servidor, igual limpiamos el estado local
    } finally {
      clearAuthCookies();
      setLoading(false);
      if (onSuccess) {
        onSuccess();
      }
    }
  };

  return (
    <button
      type="button"
      onClick={handleLogout}
      disabled={loading}
      className="btn btn-outline-danger btn-sm px-3 fw-semibold"
    >
      {loading ? 'Cerrando sesión...' : 'Cerrar Sesión'}
    </button>
  );
};

export default Logout;
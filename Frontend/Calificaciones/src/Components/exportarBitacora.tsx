import React, { useState } from 'react';
import api from '../services/api';

interface ExportarBitacoraProps {
  onError?: (msg: string) => void;
}

export const ExportarBitacora: React.FC<ExportarBitacoraProps> = ({ onError }) => {
  const [exportando, setExportando] = useState(false);

  const handleExportarCsv = async () => {
    setExportando(true);
    if (onError) onError('');

    try {
      const res = await api.get('/admin/bitacora/exportar_csv/', {
        responseType: 'blob',
        withCredentials: true,
      });

      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'Bitacora_Auditoria_NUAM.csv');
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err: any) {
      let msg = 'No se pudo generar el reporte CSV de la bitácora.';

      if (err.response?.data instanceof Blob) {
        try {
          const text = await err.response.data.text();
          const parsed = JSON.parse(text);
          msg = parsed.error || parsed.detail || msg;
        } catch {
          // Si la respuesta no es un JSON válido, se conserva el mensaje por defecto
        }
      } else {
        msg = err.response?.data?.error || err.response?.data?.detail || msg;
      }

      if (onError) onError(msg);
    } finally {
      setExportando(false);
    }
  };

  return (
    <button
      type="button"
      className="btn btn-sm btn-outline-secondary bg-white text-dark fw-semibold px-3 d-inline-flex align-items-center gap-2"
      onClick={handleExportarCsv}
      disabled={exportando}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <polyline points="7 10 12 15 17 10" />
        <line x1="12" y1="15" x2="12" y2="3" />
      </svg>
      <span>{exportando ? 'Exportando...' : 'Exportar Logs (CSV Seguro)'}</span>
    </button>
  );
};

export default ExportarBitacora;
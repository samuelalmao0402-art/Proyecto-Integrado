import React, { useEffect, useState } from 'react';
import api from '../services/api';

interface CalificacionBase {
  fuente?: string;
  tipo_calificacion?: string;
}

interface EstadisticasResponse {
  calificaciones?: number;
  eliminadas?: number;
  soft_delete?: number;
  manuales?: number;
  masivas?: number;
  total_calificaciones?: number;
  certificados_manuales?: number;
  cargas_masivas?: number;
  estado_motor?: string;
}

interface EstadisticaProps {
  refreshTrigger?: number;
}

export const Estadistica: React.FC<EstadisticaProps> = ({
  refreshTrigger = 0,
}) => {
  const [registros, setRegistros] = useState<CalificacionBase[]>([]);
  const [statsApi, setStatsApi] = useState<EstadisticasResponse | null>(null);
  const [listaCargada, setListaCargada] = useState(false);
  const [statsCargadas, setStatsCargadas] = useState(false);

  const cargarKpis = async () => {
    const [resLista, resStats] = await Promise.allSettled([
      api.get<CalificacionBase[]>('/calificaciones/'),
      api.get<EstadisticasResponse>('/calificaciones/estadisticas/'),
    ]);

    if (resLista.status === 'fulfilled' && Array.isArray(resLista.value.data)) {
      setRegistros(resLista.value.data);
      setListaCargada(true);
    }

    if (
      resStats.status === 'fulfilled' &&
      resStats.value.data &&
      typeof resStats.value.data === 'object'
    ) {
      setStatsApi(resStats.value.data);
      setStatsCargadas(true);
    }
  };

  useEffect(() => {
    cargarKpis();
  }, [refreshTrigger]);

  const manualesCalculados = registros.filter((r) => {
    const texto = String(r.fuente || r.tipo_calificacion || '').toLowerCase();
    return (
      texto.includes('manual') ||
      texto.includes('pdf') ||
      texto.includes('declaración jurada') ||
      texto.includes('declaracion jurada') ||
      texto.includes('1948') ||
      texto.trim() === 'dj'
    );
  }).length;

  const masivasCalculadas = registros.filter((r) => {
    const texto = String(r.fuente || r.tipo_calificacion || '').toLowerCase();
    return (
      texto.includes('masivo') ||
      texto.includes('csv') ||
      texto.includes('xlsx')
    );
  }).length;

  const totalCalificaciones = statsCargadas
    ? (statsApi?.calificaciones ?? statsApi?.total_calificaciones ?? 0)
    : listaCargada
      ? registros.length
      : 0;

  const totalHistoricoSii = statsCargadas
    ? (statsApi?.eliminadas ?? statsApi?.soft_delete ?? 0)
    : 0;

  const certificadosManuales = statsCargadas
    ? (statsApi?.manuales ?? statsApi?.certificados_manuales ?? 0)
    : listaCargada
      ? manualesCalculados
      : 0;

  const cargasMasivas = statsCargadas
    ? (statsApi?.masivas ?? statsApi?.cargas_masivas ?? 0)
    : listaCargada
      ? masivasCalculadas
      : 0;

  const estadoMotor = statsApi?.estado_motor || 'Operativo (SII / DJ)';

  return (
    <div className="row g-3">
      <div className="col-sm-6 col-md-4 col-xl">
        <div
          className="card border-0 shadow-sm rounded-3 bg-white h-100"
          style={{ borderTop: '3px solid #071d36' }}
        >
          <div className="card-body py-3 px-4 d-flex justify-content-between align-items-center">
            <div>
              <div className="text-muted small mb-1">
                Calificaciones Registradas
              </div>
              <div className="fs-4 fw-bold text-dark">{totalCalificaciones}</div>
            </div>
            <span style={{ color: '#2563eb' }}>
              <svg
                width="26"
                height="26"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <rect x="4" y="2" width="16" height="20" rx="2" />
                <line x1="8" y1="6" x2="16" y2="6" />
                <line x1="8" y1="10" x2="10" y2="10" />
                <line x1="14" y1="10" x2="16" y2="10" />
                <line x1="8" y1="14" x2="10" y2="14" />
                <line x1="14" y1="14" x2="16" y2="14" />
                <line x1="8" y1="18" x2="16" y2="18" />
              </svg>
            </span>
          </div>
        </div>
      </div>

      <div className="col-sm-6 col-md-4 col-xl">
        <div
          className="card border-0 shadow-sm rounded-3 bg-white h-100"
          style={{ borderTop: '3px solid #071d36' }}
        >
          <div className="card-body py-3 px-4 d-flex justify-content-between align-items-center">
            <div>
              <div className="text-muted small mb-1" style={{ lineHeight: 1.25 }}>
                Certificado PDF / DJ (Manuales)
              </div>
              <div className="fs-4 fw-bold text-dark">{certificadosManuales}</div>
            </div>
            <span className="ms-2 flex-shrink-0" style={{ color: '#e11d48' }}>
              <svg
                width="26"
                height="26"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="8" y1="13" x2="16" y2="13" />
                <line x1="8" y1="17" x2="13" y2="17" />
              </svg>
            </span>
          </div>
        </div>
      </div>

      <div className="col-sm-6 col-md-4 col-xl">
        <div
          className="card border-0 shadow-sm rounded-3 bg-white h-100"
          style={{ borderTop: '3px solid #071d36' }}
        >
          <div className="card-body py-3 px-4 d-flex justify-content-between align-items-center">
            <div>
              <div className="text-muted small mb-1">
                Cargas Masivas (XLSX / CSV)
              </div>
              <div className="fs-4 fw-bold text-dark">{cargasMasivas}</div>
            </div>
            <span style={{ color: '#16a34a' }}>
              <svg
                width="26"
                height="26"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <path d="M17.5 19H7a5 5 0 0 1-.4-9.97A6.5 6.5 0 0 1 19.3 7.3 4.5 4.5 0 0 1 17.5 19Z" />
              </svg>
            </span>
          </div>
        </div>
      </div>

      <div className="col-sm-6 col-md-6 col-xl">
        <div
          className="card border-0 shadow-sm rounded-3 bg-white h-100"
          style={{ borderTop: '3px solid #071d36' }}
        >
          <div className="card-body py-3 px-4 d-flex justify-content-between align-items-center">
            <div>
              <div className="text-muted small mb-1">
                Eliminadas (Histórico SII)
              </div>
              <div className="fs-4 fw-bold text-dark">{totalHistoricoSii}</div>
            </div>
            <span style={{ color: '#d97706' }}>
              <svg
                width="26"
                height="26"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <circle cx="12" cy="12" r="9" />
                <polyline points="12 7 12 12 15 15" />
              </svg>
            </span>
          </div>
        </div>
      </div>

      <div className="col-sm-6 col-md-6 col-xl">
        <div
          className="card border-0 shadow-sm rounded-3 bg-white h-100"
          style={{ borderTop: '3px solid #071d36' }}
        >
          <div className="card-body py-3 px-4 d-flex justify-content-between align-items-center">
            <div>
              <div className="text-muted small mb-1">
                Estado Motor de Factores
              </div>
              <div className="fs-6 fw-bold" style={{ color: '#16a34a' }}>
                {estadoMotor}
              </div>
            </div>
            <span style={{ color: '#eab308' }}>
              <svg
                width="26"
                height="26"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <rect x="7" y="7" width="10" height="10" rx="2" />
                <line x1="9" y1="2" x2="9" y2="7" />
                <line x1="15" y1="2" x2="15" y2="7" />
                <line x1="9" y1="17" x2="9" y2="22" />
                <line x1="15" y1="17" x2="15" y2="22" />
                <line x1="2" y1="9" x2="7" y2="9" />
                <line x1="2" y1="15" x2="7" y2="15" />
                <line x1="17" y1="9" x2="22" y2="9" />
                <line x1="17" y1="15" x2="22" y2="15" />
              </svg>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Estadistica;
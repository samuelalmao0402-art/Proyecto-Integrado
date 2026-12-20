import React, { useEffect, useState } from 'react';
import api from '../services/api';
import InputFecha from './InputFecha';

interface CalificacionesProps {
  onRegistroExitoso?: (mensaje?: string) => void;
}

const ANIO_ACTUAL = new Date().getFullYear();
const ANIO_MINIMO = 2010;
const FOLIO_DEFECTO = 'SIN-FOLIO';
const MAX_FOLIO_LARGO = 50;
// Largo máximo del RUT / ID emisor: RUT Chile 12345678-K (10), RUC Perú 20123456789 (11),
// NIT Colombia 900123456-8 (11) o con cédula de 10 dígitos 1234567890-1 (12).
const MAX_RUT_LARGO = 12;
// Monto: el modelo admite 38 enteros + 2 decimales, pero con el multiplicador por defecto
// (0.00000000004) el factor supera 1 sobre 25.000.000.000. 14 caracteres = "25000000000.00".
const MAX_MONTO_LARGO = 14;
const FACTOR_VACIO = '0.00000000';
const MULTIPLICADOR_DEFECTO = 0.00000000004;
const REGEX_RUT = /^(?=[0-9\-kK]{7,15}$)[0-9\-]+-?[kK]?$/;
const REGEX_RAZON_SOCIAL = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9\s.,&\-()]{3,150}$/;
const REGEX_FECHA_YYYY_MM_DD = /^\d{4}-\d{2}-\d{2}$/;

function normalizarNumeroStr(raw: string): string {
  return raw.replace(',', '.').trim();
}

function esFechaValidaYYYYMMDD(fechaStr: string): boolean {
  if (!REGEX_FECHA_YYYY_MM_DD.test(fechaStr)) return false;
  const [y, m, d] = fechaStr.split('-').map(Number);
  if (y < ANIO_MINIMO || y > ANIO_ACTUAL) return false;
  const fecha = new Date(Date.UTC(y, m - 1, d));
  return (
    fecha.getUTCFullYear() === y &&
    fecha.getUTCMonth() === m - 1 &&
    fecha.getUTCDate() === d
  );
}

function construirTextoDetalles(
  tipoSociedad: string,
  fechaPago: string,
  observaciones: string
): string {
  const partes: string[] = [];
  if (tipoSociedad) partes.push(`Tipo sociedad: ${tipoSociedad}`);
  if (fechaPago) partes.push(`Fecha pago: ${fechaPago}`);
  if (observaciones) partes.push(`Observaciones: ${observaciones}`);
  return partes.join(' | ');
}

function calcularFactorVistaPrevia(
  montoRaw: string,
  sumaMontosRaw = ''
): { valor: string; fueraDeRango: boolean } {
  const montoLimpio = normalizarNumeroStr(montoRaw);
  const monto = Number(montoLimpio);
  if (!montoLimpio || Number.isNaN(monto) || monto <= 0) {
    return { valor: FACTOR_VACIO, fueraDeRango: false };
  }

  let factor = 0;
  const sumaLimpia = normalizarNumeroStr(sumaMontosRaw);
  if (sumaLimpia !== '') {
    const suma = Number(sumaLimpia);
    if (Number.isNaN(suma) || suma <= 0) {
      return { valor: FACTOR_VACIO, fueraDeRango: false };
    }
    factor = monto / suma;
  } else {
    factor = monto * MULTIPLICADOR_DEFECTO;
  }

  const fueraDeRango = factor < 0 || factor > 1;
  return {
    valor: factor.toFixed(8),
    fueraDeRango,
  };
}

export const Calificaciones: React.FC<CalificacionesProps> = ({
  onRegistroExitoso,
}) => {
  const [rutEmisor, setRutEmisor] = useState('');
  const [mercado, setMercado] = useState('Chile (BCS)');
  const [razonSocial, setRazonSocial] = useState('');
  const [periodoAnual, setPeriodoAnual] = useState('');
  const [tipoDocumento, setTipoDocumento] = useState('Certificado PDF');
  const [folioCertificado, setFolioCertificado] = useState(FOLIO_DEFECTO);
  const [montoDeclarado, setMontoDeclarado] = useState('');
  const [factorCalculado, setFactorCalculado] = useState(FACTOR_VACIO);
  const [factorFueraDeRango, setFactorFueraDeRango] = useState(false);

  // Detalle adicional desplegable
  const [mostrarDetalleAdicional, setMostrarDetalleAdicional] = useState(false);
  const [tipoSociedad, setTipoSociedad] = useState('');
  const [fechaPago, setFechaPago] = useState('');
  const [observaciones, setObservaciones] = useState('');

  const [guardando, setGuardando] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  // Oculta la alerta automáticamente (error: 8 s).
  useEffect(() => {
    if (!errorMsg) return;
    const timer = window.setTimeout(() => setErrorMsg(''), 8000);
    return () => window.clearTimeout(timer);
  }, [errorMsg]);
  // Oculta la alerta automáticamente (éxito: 5 s).
  useEffect(() => {
    if (!successMsg) return;
    const timer = window.setTimeout(() => setSuccessMsg(''), 5000);
    return () => window.clearTimeout(timer);
  }, [successMsg]);

  useEffect(() => {
    const preview = calcularFactorVistaPrevia(montoDeclarado);
    setFactorCalculado(preview.valor);
    setFactorFueraDeRango(preview.fueraDeRango);
  }, [montoDeclarado]);

  const handleLimpiar = () => {
    setRutEmisor('');
    setMercado('Chile (BCS)');
    setRazonSocial('');
    setPeriodoAnual('');
    setTipoDocumento('Certificado PDF');
    setFolioCertificado(FOLIO_DEFECTO);
    setMontoDeclarado('');
    setFactorCalculado(FACTOR_VACIO);
    setFactorFueraDeRango(false);
    setTipoSociedad('');
    setFechaPago('');
    setObservaciones('');
    setErrorMsg('');
    setSuccessMsg('');
  };

  const handleSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const rutLimpio = rutEmisor.trim();
    const razonLimpia = razonSocial.trim();
    const folioLimpio = folioCertificado.trim();
    const montoLimpio = normalizarNumeroStr(montoDeclarado);
    const tipoSociedadLimpio = tipoSociedad.trim().toUpperCase();
    const fechaPagoLimpia = fechaPago.trim();
    const observacionesLimpias = observaciones.trim();
    const fechaFinal = periodoAnual.trim();

    if (!rutLimpio || !razonLimpia || !montoLimpio || !fechaFinal) {
      setErrorMsg('Completa RUT / ID Emisor, Razón Social, Período y Monto Declarado.');
      return;
    }

    if (!REGEX_RUT.test(rutLimpio)) {
      setErrorMsg('RUT o ID de emisor inválido.');
      return;
    }

    if (!REGEX_RAZON_SOCIAL.test(razonLimpia)) {
      setErrorMsg(
        'La razón social contiene caracteres no permitidos, es muy corta o supera los 150 caracteres.'
      );
      return;
    }

    if (folioLimpio.length > MAX_FOLIO_LARGO) {
      setErrorMsg('El folio del certificado no puede superar los 50 caracteres.');
      return;
    }

    if (!esFechaValidaYYYYMMDD(fechaFinal)) {
      setErrorMsg(
        `El período debe tener formato YYYY-MM-DD y un año entre ${ANIO_MINIMO} y ${ANIO_ACTUAL}.`
      );
      return;
    }

    if (tipoSociedadLimpio && tipoSociedadLimpio !== 'A' && tipoSociedadLimpio !== 'C') {
      setErrorMsg('El tipo de sociedad debe ser A o C.');
      return;
    }

    if (!fechaPagoLimpia) {
      setErrorMsg(
        `La fecha de pago es obligatoria y debe tener formato YYYY-MM-DD (${ANIO_MINIMO} a ${ANIO_ACTUAL}).`
      );
      return;
    }

    if (!esFechaValidaYYYYMMDD(fechaPagoLimpia)) {
      setErrorMsg(
        `La fecha de pago debe tener formato YYYY-MM-DD y un año entre ${ANIO_MINIMO} y ${ANIO_ACTUAL}.`
      );
      return;
    }

    const detallesTexto = construirTextoDetalles(
      tipoSociedadLimpio,
      fechaPagoLimpia,
      observacionesLimpias
    );
    const folioFinal = folioLimpio || FOLIO_DEFECTO;

    setGuardando(true);
    try {
      const payload: Record<string, string> = {
        rut_emisor: rutLimpio,
        razon_social: razonLimpia,
        mercado,
        periodo_anual: fechaFinal,
        monto_declarado: montoLimpio,
        tipo_calificacion: tipoDocumento,
        fuente: tipoDocumento,
        folio_certificado: folioFinal,
        fecha_pago: fechaPagoLimpia,
        detalles_calificacion: detallesTexto,
      };

      if (tipoSociedadLimpio) {
        payload.tipo_sociedad = tipoSociedadLimpio;
      }
      if (observacionesLimpias) {
        payload.observaciones = observacionesLimpias;
      }

      const factorNum = Number(factorCalculado);
      if (
        !factorFueraDeRango &&
        factorCalculado.trim() !== '' &&
        !Number.isNaN(factorNum) &&
        factorNum >= 0 &&
        factorNum <= 1
      ) {
        payload.factor_calculado = factorCalculado.trim();
      }

      const res = await api.post('/calificaciones/', payload);
      const msg =
        res.data?.mensaje || 'Calificación tributaria validada y guardada con éxito.';

      setSuccessMsg(msg);
      handleLimpiar();
      window.dispatchEvent(new Event('auditoria:actualizar'));
      if (onRegistroExitoso) onRegistroExitoso(msg);
    } catch (error: any) {
      const data = error.response?.data;
      // Bloqueo por regla de negocio (409): la calificación viene de una carga masiva
      // o está en Histórico SII. No hay nada que corregir en este formulario, así que
      // se limpian los campos y se deja visible solo el mensaje.
      // Importante: limpiar ANTES de setErrorMsg, porque handleLimpiar borra el mensaje.
      if (error.response?.status === 409 && (data?.origen === 'masiva' || data?.historico)) {
        handleLimpiar();
      }
      setErrorMsg(
        data?.error ||
          data?.detail ||
          'No se pudo registrar la calificación.'
      );
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="card border-0 shadow-sm rounded-3 bg-white">
      <div className="card-body p-4">
        <div className="d-flex align-items-center gap-2 mb-3">
          <span style={{ color: '#2563eb' }}>
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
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
          <h6 className="fw-bold text-dark mb-0">
            Ingreso Manual PDF y Cálculo de Factor
          </h6>
        </div>

        {errorMsg && (
          <div className="alert alert-danger py-2 px-3 small mb-3">
            {errorMsg}
          </div>
        )}
        {successMsg && (
          <div className="alert alert-success py-2 px-3 small mb-3">
            {successMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="row g-3">
          <div className="col-sm-6">
            <label
              className="form-label fw-semibold text-dark mb-1"
              style={{ fontSize: '0.78rem' }}
            >
              RUT / ID Emisor
            </label>
            <input
              type="text"
              className="form-control form-control-sm"
              placeholder={
                mercado === 'Perú (BVL)'
                  ? 'RUC: 20123456789 (11 dígitos, sin guion)'
                  : mercado === 'Colombia (BVC)'
                    ? 'NIT: 900123456-8'
                    : 'RUT: 76543210-3'
              }
              value={rutEmisor}
              maxLength={MAX_RUT_LARGO}
              onChange={(e) => setRutEmisor(e.target.value.replace(/[^0-9kK-]/g, '').toUpperCase())}
            />
          </div>

          <div className="col-sm-6">
            <label
              className="form-label fw-semibold text-dark mb-1"
              style={{ fontSize: '0.78rem' }}
            >
              Mercado Regional
            </label>
            <select
              aria-label="Mercado Regional"
              className="form-select form-select-sm"
              value={mercado}
              onChange={(e) => setMercado(e.target.value)}
            >
              <option value="Chile (BCS)">Chile (BCS)</option>
              <option value="Perú (BVL)">Perú (BVL)</option>
              <option value="Colombia (BVC)">Colombia (BVC)</option>
            </select>
          </div>

          <div className="col-12">
            <label
              className="form-label fw-semibold text-dark mb-1"
              style={{ fontSize: '0.78rem' }}
            >
              Razón Social Empresa Emisora
            </label>
            <input
              type="text"
              maxLength={150}
              className="form-control form-control-sm"
              placeholder="Ej: Banco Itaú Chile / Ecopetrol"
              value={razonSocial}
              onChange={(e) => setRazonSocial(e.target.value)}
            />
          </div>

          <div className="col-sm-6">
            <label
              className="form-label fw-semibold text-dark mb-1"
              style={{ fontSize: '0.78rem' }}
            >
              Período (YYYY-MM-DD)
            </label>
            <InputFecha
              ariaLabel="Período"
              placeholder="Ej: 2025-12-31"
              minYear={ANIO_MINIMO}
              maxYear={ANIO_ACTUAL}
              className="form-control form-control-sm"
              value={periodoAnual}
              onChange={(val) => setPeriodoAnual(val)}
            />
          </div>

          <div className="col-sm-6">
            <label
              className="form-label fw-semibold text-dark mb-1"
              style={{ fontSize: '0.78rem' }}
            >
              Tipo Documento
            </label>
            <select
              aria-label="Tipo Documento"
              className="form-select form-select-sm"
              value={tipoDocumento}
              onChange={(e) => setTipoDocumento(e.target.value)}
            >
              <option value="Certificado PDF">Certificado PDF</option>
              <option value="Declaración Jurada">Declaración Jurada</option>
            </select>
          </div>

          <div className="col-sm-6">
            <label
              className="form-label fw-semibold text-dark mb-1"
              style={{ fontSize: '0.78rem' }}
            >
              Monto Declarado ($)
            </label>
            <input
              type="number"
              step="any"
              min="0.01"
              className="form-control form-control-sm"
              placeholder="2000000"
              value={montoDeclarado}
              onChange={(e) => {
                // type="number" ignora maxLength, por eso se corta aquí.
                if (e.target.value.length <= MAX_MONTO_LARGO) setMontoDeclarado(e.target.value);
              }}
            />
          </div>

          <div className="col-sm-6">
            <label
              className="form-label fw-semibold text-dark mb-1"
              style={{ fontSize: '0.78rem' }}
            >
              Factor Calculado (SII)
            </label>
            <input
              type="text"
              readOnly
              className={`form-control form-control-sm fw-bold bg-light ${
                factorFueraDeRango ? 'is-invalid text-danger' : ''
              }`}
              style={{ color: factorFueraDeRango ? '#dc2626' : '#2563eb' }}
              value={factorCalculado}
              title="Calculado automáticamente (monto × 0.00000000004, rango 0 a 1)"
            />
            {factorFueraDeRango && (
              <div
                className="invalid-feedback d-block"
                style={{ fontSize: '0.72rem' }}
              >
                El factor supera 1; reduce el monto declarado.
              </div>
            )}
          </div>

          {/* Botón y div desplegable de detalle adicional en naranja */}
          <div className="col-12">
            <button
              type="button"
              className="btn btn-sm w-100 d-flex align-items-center justify-content-between py-1.5 px-3 fw-semibold"
              aria-expanded={mostrarDetalleAdicional}
              onClick={() => setMostrarDetalleAdicional((prev) => !prev)}
              style={{
                backgroundColor: mostrarDetalleAdicional ? '#f97316' : '#fff7ed',
                borderColor: '#f97316',
                color: mostrarDetalleAdicional ? '#ffffff' : '#c2410c',
                transition: 'all 0.15s ease',
              }}
            >
              <span style={{ fontSize: '0.78rem' }}>
                Detalle adicional (Fecha pago obligatoria · Tipo sociedad, Folio, Observaciones)
              </span>
              <span className="small">
                {mostrarDetalleAdicional ? 'Ocultar ▲' : 'Mostrar ▼'}
              </span>
            </button>

            {mostrarDetalleAdicional && (
              <div
                className="border rounded-2 p-3 mt-2"
                style={{
                  backgroundColor: '#fff7ed',
                  borderColor: '#fdba74',
                }}
              >
                <div className="row g-2">
                  <div className="col-sm-6">
                    <label
                      className="form-label fw-semibold text-dark mb-1"
                      style={{ fontSize: '0.75rem' }}
                    >
                      Tipo de Sociedad (A / C)
                    </label>
                    <select
                      aria-label="Tipo de Sociedad"
                      className="form-select form-select-sm bg-white"
                      value={tipoSociedad}
                      onChange={(e) => setTipoSociedad(e.target.value)}
                    >
                      <option value="">No especificada</option>
                      <option value="A">A</option>
                      <option value="C">C</option>
                    </select>
                  </div>

                  <div className="col-sm-6">
                    <label
                      className="form-label fw-semibold text-dark mb-1"
                      style={{ fontSize: '0.75rem' }}
                    >
                      Fecha de Pago (YYYY-MM-DD) *
                    </label>
                    <InputFecha
                      ariaLabel="Fecha de Pago"
                      placeholder="Ej: 2025-12-15"
                      minYear={ANIO_MINIMO}
                      maxYear={ANIO_ACTUAL}
                      className="form-control form-control-sm bg-white"
                      value={fechaPago}
                      onChange={(val) => setFechaPago(val)}
                    />
                  </div>

                  <div className="col-12">
                    <label
                      className="form-label fw-semibold text-dark mb-1"
                      style={{ fontSize: '0.75rem' }}
                    >
                      Folio Certificado
                    </label>
                    <input
                      type="text"
                      maxLength={MAX_FOLIO_LARGO}
                      className="form-control form-control-sm bg-white"
                      placeholder={FOLIO_DEFECTO}
                      value={folioCertificado}
                      onChange={(e) => setFolioCertificado(e.target.value)}
                    />
                  </div>

                  <div className="col-12">
                    <label
                      className="form-label fw-semibold text-dark mb-1"
                      style={{ fontSize: '0.75rem' }}
                    >
                      Observaciones / Anotaciones
                    </label>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm bg-white"
                      placeholder="Anotaciones adicionales de la calificación..."
                      value={observaciones}
                      onChange={(e) => setObservaciones(e.target.value)}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="col-12 pt-1">
            <button
              type="submit"
              className="btn btn-sm fw-semibold text-white w-100 py-2 d-inline-flex align-items-center justify-content-center gap-2"
              style={{ backgroundColor: '#f97316', borderColor: '#f97316' }}
              disabled={guardando}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <circle cx="12" cy="12" r="9" />
                <line x1="12" y1="8" x2="12" y2="16" />
                <line x1="8" y1="12" x2="16" y2="12" />
              </svg>
              <span>
                {guardando ? 'Validando...' : 'Validar y Guardar Calificación'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default Calificaciones;
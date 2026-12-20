import React, { useRef } from 'react';
// Esta funcion se implemento ya que el formato de fecha por el equipo es YYYY-MM-DD entonces al usar el calendario 
// nativo del navegador entregaba el inverso de la fecha DD-MM-YYYY para mantener la coherencia se creo este archivo para mantener la consistencia y formato con las validaciones del Backend

interface InputFechaProps {
    id?: string;
    name?: string;
    value: string;
    onChange: (value: string) => void;
    onBlur?: () => void;
    placeholder?: string;
    minYear?: number;
    maxYear?: number;
    disabled?: boolean;
    required?: boolean;
    className?: string;
    ariaLabel?: string;
    }

    function formatearMascaraISO(raw: string): string {
    const digits = raw.replace(/\D/g, '').slice(0, 8);
    const year = digits.slice(0, 4);
    const month = digits.slice(4, 6);
    const day = digits.slice(6, 8);

    if (digits.length <= 4) return year;
    if (digits.length <= 6) return `${year}-${month}`;
    return `${year}-${month}-${day}`;
    }

    export function esFechaISOValida(
    value: string,
    minYear = 2010,
    maxYear = new Date().getFullYear()
    ): boolean {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (!match) return false;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);

    if (year < minYear || year > maxYear) return false;
    if (month < 1 || month > 12) return false;
    if (day < 1 || day > 31) return false;

    const date = new Date(Date.UTC(year, month - 1, day));
    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
    );
    }

    export const InputFecha: React.FC<InputFechaProps> = ({
    id,
    name,
    value,
    onChange,
    onBlur,
    placeholder = 'YYYY-MM-DD',
    minYear = 2010,
    maxYear = new Date().getFullYear(),
    disabled = false,
    required = false,
    className = '',
    ariaLabel,
    }) => {
    const datePickerRef = useRef<HTMLInputElement | null>(null);

    const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        onChange(formatearMascaraISO(e.target.value));
    };

    const handleOpenPicker = () => {
        if (disabled || !datePickerRef.current) return;

        if (esFechaISOValida(value, minYear, maxYear)) {
        datePickerRef.current.value = value;
        } else {
        datePickerRef.current.value = '';
        }

        if (typeof datePickerRef.current.showPicker === 'function') {
        datePickerRef.current.showPicker();
        } else {
        datePickerRef.current.click();
        }
    };

    const handlePickerChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.value) {
        onChange(e.target.value);
        onBlur?.();
        }
    };

    return (
        <div className="position-relative">
        <input
            id={id}
            name={name}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            maxLength={10}
            value={value}
            placeholder={placeholder}
            disabled={disabled}
            required={required}
            aria-label={ariaLabel}
            onChange={handleTextChange}
            onBlur={onBlur}
            className={`form-control form-control-sm pe-4 ${className}`}
        />

        <button
            type="button"
            onClick={handleOpenPicker}
            disabled={disabled}
            aria-label="Seleccionar fecha en calendario"
            title="Abrir calendario"
            className="btn btn-link text-secondary p-0 position-absolute top-50 end-0 translate-middle-y me-2 d-inline-flex align-items-center justify-content-center text-decoration-none"
            style={{ lineHeight: 1 }}
        >
            <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            >
            <rect x="3" y="5" width="18" height="16" rx="2" />
            <path d="M16 3v4" />
            <path d="M8 3v4" />
            <path d="M3 10h18" />
            </svg>
        </button>

        <input
            ref={datePickerRef}
            type="date"
            tabIndex={-1}
            aria-hidden="true"
            min={`${minYear}-01-01`}
            max={`${maxYear}-12-31`}
            onChange={handlePickerChange}
            style={{
            position: 'absolute',
            opacity: 0,
            width: 0,
            height: 0,
            pointerEvents: 'none',
            }}
        />
        </div>
    );
};
export default InputFecha;
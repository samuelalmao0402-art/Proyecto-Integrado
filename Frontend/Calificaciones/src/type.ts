export interface UsuarioInfo {
    id: number;
    nombre: string;
    email_inst: string;
    es_admin: boolean;
    codigo_corredor?: string | null; 
}

export interface LoginResponse {
    mensaje: string;
    access: string;
    refresh: string;
    expira_en_segundos?: number;
    usuario: UsuarioInfo;
}

export interface EstadisticasDashboard {
    calificaciones: number;
    manuales: number;
    masivas: number;
}

export interface CalificacionItem {
    id_calificacion: number;
    rut_emisor: string;
    razon_social: string;
    mercado: string;
    periodo_anual: string;
    monto_declarado: number | string;
    factor_calculado: number | string;
    fuente?: string;
    informacion_verificada?: boolean;
}

export interface CalificacionPayload {
    rut_emisor: string;
    razon_social: string;
    mercado: string;
    periodo_anual: string; // YYYY-MM-DD
    monto_declarado: number | string;
    factor_calculado: number | string;
    fuente?: string;
    tipo_calificacion?: string;
    detalles_calificacion?: string;
    folio_certificado?: string;
}

export interface UsuarioAdminItem {
    id: number;
    nombre: string;
    email: string;
    rol: string;
    estado: 'Activo' | 'Inactivo' | string;
    requiere_reset: boolean;
}

export interface CrearUsuarioPayload {
    nombre: string;
    email: string;
    rol?: string;
    codigo_corredor?: string;
    area_analisis?: string;
}

export interface TokenRecuperacionRespuesta {
    mensaje?: string;
    codigo_corredor?: string;
    token_recuperacion?: string;
    minutos_expiracion?: number;
    expiracion?: string;
    requiere_reset_password?: boolean;
}

export interface ConfirmarPasswordPayload {
    token: string;
    nueva_password: string;
    confirmar_password: string;
}

export interface LogAuditoriaItem {
    id: number;
    usuario: string;
    fecha: string;
    accion: string;
    detalle: string;
}

export interface PaginatedResponse<T> {
    count: number;
    next: string | null;
    previous: string | null;
    results: T[];
}

export interface RespaldoItem {
    id: string;
    id_num: number;
    fecha: string;
    ruta: string;
    estado: string;
}
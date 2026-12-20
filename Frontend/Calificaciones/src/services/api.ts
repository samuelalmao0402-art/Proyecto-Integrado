import axios, { AxiosError } from 'axios';

const API_BASE_URL = '/api';

export function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
  return match ? decodeURIComponent(match[2]) : null;
}

export function clearAuthCookies(): void {
  if (typeof document === 'undefined') return;
  document.cookie = 'nuam_user=; path=/; max-age=0; SameSite=Lax';
  document.cookie = 'csrftoken=; path=/; max-age=0; SameSite=Lax';
}

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  xsrfCookieName: 'csrftoken',
  xsrfHeaderName: 'X-CSRFToken',
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config: any) => {
  const method = (config.method || 'get').toUpperCase();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const csrfToken = getCookie('csrftoken');
    if (csrfToken) {
      config.headers = config.headers || {};
      config.headers['X-CSRFToken'] = csrfToken;
    }
  }

  if (config.data instanceof FormData && config.headers?.['Content-Type']) {
    delete config.headers['Content-Type'];
  }

  return config;
});

// Mensajes con los que el backend indica que la sesión ya no existe.
// DRF responde 403 cuando no hay credenciales (tal como está documentado en el informe),
// por eso no basta con mirar el 401.
const MENSAJES_SESION_PERDIDA = [
  'Authentication credentials were not provided.',
  'Las credenciales de autenticación no se proveyeron.',
  'Sesión expirada. Inicia sesión nuevamente.',
  'Tu sesión ha expirado. Inicia sesión nuevamente.',
  'Usuario desactivado.',
];

export const EVENTO_SESION_EXPIRADA = 'nuam:sesion-expirada';

api.interceptors.response.use(
  (response) => response,
  (error: AxiosError<{ detail?: string }>) => {
    const status = error.response?.status;
    const url = error.config?.url || '';
    const esRutaPublica = ['/login', '/logout', '/solicitar_recuperacion', '/confirmar_password'].some((r) =>
      url.includes(r)
    );
    const detalle = error.response?.data?.detail || '';
    const sesionPerdida =
      status === 401 || (status === 403 && MENSAJES_SESION_PERDIDA.includes(detalle));

    if (sesionPerdida && !esRutaPublica) {
      clearAuthCookies();
      // Antes solo se borraba la cookie y la pantalla quedaba "colgada" en el dashboard.
      // Ahora App escucha este evento y vuelve al login con un aviso.
      window.dispatchEvent(new CustomEvent(EVENTO_SESION_EXPIRADA));
    }

    return Promise.reject(error);
  }
);

export default api;
from django.urls import path
from . import views

urlpatterns = [
    # Autenticación y Recuperación
    path('api/login/', views.LoginAPIView.as_view(), name='login_api'),
    path('api/logout/', views.LogoutAPIView.as_view(), name='logout_api'),
    path('api/solicitar_recuperacion/', views.SolicitarRecuperacionAPIView.as_view(), name='solicitar_recuperacion_api'),
    path('api/confirmar_password/', views.ConfirmarPasswordTokenAPIView.as_view(), name='confirmar_password_token'),

    # Módulo Corredor / Analista (CRUD Calificaciones Tributarias)
    path('api/calificaciones/', views.CalificacionAPIView.as_view(), name='api_calificaciones_list_create'),
    path('api/calificaciones/<int:pk>/', views.CalificacionDetalleAPIView.as_view(), name='api_calificacion_detalle'),
    path('api/calificaciones/buscar/', views.CalificacionDetalleAPIView.as_view(), name='api_calificacion_buscar'),
    path('api/carga_masiva/', views.CargaMasivaAPIView.as_view(), name='carga_masiva'),
    path('api/calificaciones/exportar_csv/', views.ExportarCalificacionesCSVAPIView.as_view(), name='api_calificaciones_exportar_csv'),
    path('api/calificaciones/estadisticas/', views.EstadisticasDashboardAPIView.as_view(), name='api_calificaciones_estadisticas'),

    # Módulo Administrador Global (RBAC, Auditoría, Respaldos y Dashboard)
    path('api/admin/usuarios/', views.UsuarioAdminAPIView.as_view(), name='api_admin_usuarios'),
    path('api/admin/usuarios/<int:pk>/', views.UsuarioAdminAPIView.as_view(), name='api_admin_usuarios_detalle'),
    path('api/admin/bitacora/', views.BitacoraAPIView.as_view(), name='api_admin_bitacora'),
    path('api/admin/bitacora/exportar_csv/', views.ExportarBitacoraCSVAPIView.as_view(), name='exportar_bitacora_csv'),
    path('api/admin/respaldos/', views.RespaldoAPIView.as_view(), name='api_admin_respaldos'),
    
]

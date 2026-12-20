import io
from datetime import timedelta
import pandas as pd
import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from .models import (
    CalificacionTributaria,
    CorredorAnalista,
    LogAuditoria,
    RespaldoBD,
    RolRBAC,
    Usuario,
)


@pytest.fixture
def api_client():
    return APIClient()


@pytest.fixture
def rol_corredor(db):
    rol, _ = RolRBAC.objects.get_or_create(
        nombre_rol="Corredor / Analista",
        defaults={"privilegios": "Lectura/Escritura", "descripcion": "Rol corredor"},
    )
    return rol


@pytest.fixture
def rol_admin(db):
    rol, _ = RolRBAC.objects.get_or_create(
        nombre_rol="Administrador Global",
        defaults={"privilegios": "Todos", "descripcion": "Rol admin"},
    )
    return rol


@pytest.fixture
def corredor_user(db, rol_corredor):
    user = Usuario.objects.create_user(
        nombre="Corredor Prueba",
        email_inst="corredor@nuam.com",
        password="PasswordSeguro123!",
        id_rol=rol_corredor,
        estado_cuenta=True,
    )
    CorredorAnalista.objects.get_or_create(
        id_usuario=user,
        defaults={"codigo_corredor": "COR-001", "area_analisis": "Analisis Tributario"},
    )
    return user


@pytest.fixture
def segundo_corredor(db, rol_corredor):
    user = Usuario.objects.create_user(
        nombre="Cristóbal Rojas",
        email_inst="c.rojas@nuam.com",
        password="PasswordSeguro123!",
        id_rol=rol_corredor,
        estado_cuenta=True,
    )
    CorredorAnalista.objects.get_or_create(
        id_usuario=user,
        defaults={"codigo_corredor": "COR-002", "area_analisis": "Analisis Tributario"},
    )
    return user


@pytest.fixture
def admin_user(db, rol_admin):
    return Usuario.objects.create_user(
        nombre="Admin Prueba",
        email_inst="admin@nuam.com",
        password="AdminPasswordSeguro123!",
        id_rol=rol_admin,
        estado_cuenta=True,
        is_staff=True,
    )


@pytest.mark.django_db
class TestAuthYRecuperacion:
    def test_login_exitoso_retorna_tokens_y_usuario(self, api_client, corredor_user):
        resp = api_client.post(
            "/api/login/",
            {"email_inst": "corredor@nuam.com", "password": "PasswordSeguro123!"},
            format="json",
        )
        assert resp.status_code == status.HTTP_200_OK
        assert "access" in resp.data
        assert resp.data["usuario"]["email_inst"] == "corredor@nuam.com"

    def test_login_credenciales_invalidas_retorna_401(self, api_client, corredor_user):
        resp = api_client.post(
            "/api/login/",
            {"email_inst": "corredor@nuam.com", "password": "ClaveIncorrecta123!"},
            format="json",
        )
        assert resp.status_code == status.HTTP_401_UNAUTHORIZED

    def test_solicitar_recuperacion_corredor_marca_flag_y_audita(self, api_client, corredor_user):
        resp = api_client.post(
            "/api/solicitar_recuperacion/",
            {"email": "corredor@nuam.com"},
            format="json",
        )
        corredor_user.refresh_from_db()
        assert resp.status_code == status.HTTP_200_OK
        assert corredor_user.requiere_reset_password is True
        assert LogAuditoria.objects.filter(
            id_usuario=corredor_user, accion_realizada="SOLICITUD_RESET_PASSWORD"
        ).exists()

    def test_solicitar_recuperacion_admin_bloqueada_sin_revelar_rol(self, api_client, admin_user):
        resp = api_client.post(
            "/api/solicitar_recuperacion/",
            {"email": "admin@nuam.com"},
            format="json",
        )
        # Responde 200 igual que a un corredor (no revela que es admin), pero no lo habilita
        assert resp.status_code == status.HTTP_200_OK
        assert LogAuditoria.objects.filter(accion_realizada="RESET_ADMIN_BLOQUEADO").exists()


@pytest.mark.django_db
class TestCalificaciones:
    def _payload_base(self, rut="800112233-K", razon="Inversiones Andina S.A.", periodo="2025-12-31", monto="100000"):
        return {
            "rut_emisor": rut,
            "razon_social": razon,
            "mercado": "Chile (BCS)",
            "periodo_anual": periodo,
            "monto_declarado": monto,
            "factor_calculado": "0.00000000004",
            "detalles_calificacion": "Tipo sociedad: A | Fecha de pago: 2025-12-15",
        }

    def test_crear_calificacion_y_consultar_estadisticas(self, api_client, corredor_user):
        api_client.force_authenticate(user=corredor_user)

        resp_post = api_client.post("/api/calificaciones/", self._payload_base(), format="json")
        assert resp_post.status_code == status.HTTP_201_CREATED
        assert CalificacionTributaria.objects.count() == 1

        resp_stats = api_client.get("/api/calificaciones/estadisticas/")
        assert resp_stats.status_code == status.HTTP_200_OK
        assert resp_stats.data["calificaciones"] == 1
        assert resp_stats.data["manuales"] == 1

    def test_crear_calificacion_anio_fuera_de_rango_retorna_400(self, api_client, corredor_user):
        api_client.force_authenticate(user=corredor_user)

        payload = self._payload_base(
            rut="76123456-0",
            razon="Empresa Antigua SpA",
            periodo="1990-01-01",
            monto="50000",
        )
        resp = api_client.post("/api/calificaciones/", payload, format="json")
        assert resp.status_code == status.HTTP_400_BAD_REQUEST

    def test_delete_aplica_soft_delete_y_registra_auditoria(self, api_client, corredor_user):
        api_client.force_authenticate(user=corredor_user)
        resp_post = api_client.post(
            "/api/calificaciones/",
            self._payload_base(rut="76987654-5", razon="Valores Sur S.A.", periodo="2025-06-30", monto="80000"),
            format="json",
        )
        assert resp_post.status_code == status.HTTP_201_CREATED
        cal_id = resp_post.data["id_calificacion"]
        calificacion = CalificacionTributaria.objects.get(pk=cal_id)

        resp_del = api_client.delete(f"/api/calificaciones/{cal_id}/")
        calificacion.refresh_from_db()

        assert resp_del.status_code == status.HTTP_200_OK
        assert calificacion.informacion_verificada is False
        assert LogAuditoria.objects.filter(
            id_calificacion=calificacion, accion_realizada="SOFT_DELETE"
        ).exists()

    def test_corredor_no_puede_eliminar_calificacion_de_otro_corredor(
        self, api_client, corredor_user, segundo_corredor
    ):
        api_client.force_authenticate(user=corredor_user)
        resp_post = api_client.post(
            "/api/calificaciones/",
            self._payload_base(rut="76123456-0", razon="Inversiones Cordillera SpA", monto="250000"),
            format="json",
        )
        assert resp_post.status_code == status.HTTP_201_CREATED
        cal_id = resp_post.data["id_calificacion"]
        calificacion = CalificacionTributaria.objects.get(pk=cal_id)

        api_client.force_authenticate(user=segundo_corredor)
        resp_del = api_client.delete(f"/api/calificaciones/{cal_id}/")

        assert resp_del.status_code in (status.HTTP_403_FORBIDDEN, status.HTTP_404_NOT_FOUND)
        calificacion.refresh_from_db()
        assert calificacion.informacion_verificada is True


@pytest.mark.django_db
class TestCargaMasiva:
    def test_carga_masiva_csv_valida(self, api_client, corredor_user):
        api_client.force_authenticate(user=corredor_user)

        csv_data = (
            "rut_emisor,razon_social,mercado,periodo_anual,monto_declarado,fecha_pago,tipo_sociedad\n"
            "800112233-K,Emisor Uno SpA,Chile (BCS),2025-12-31,100000,2025-12-15,A\n"
            "76543210-3,Emisor Dos S.A.,Chile (BCS),2025-12-31,200000,2025-12-15,C\n"
        ).encode("utf-8")

        archivo = SimpleUploadedFile("lote_prueba.csv", csv_data, content_type="text/csv")
        resp = api_client.post(
            "/api/carga_masiva/",
            {"archivo_masivo": archivo},
            format="multipart",
        )

        assert resp.status_code == status.HTTP_201_CREATED
        assert resp.data["creados"] == 2
        assert CalificacionTributaria.objects.count() == 2

    def test_carga_masiva_xlsx_valida_con_openpyxl(self, api_client, corredor_user):
        api_client.force_authenticate(user=corredor_user)

        df = pd.DataFrame([
            {
                "RUT_EMISOR": "800112233-K",
                "RAZON_SOCIAL": "Emisor Excel S.A.",
                "MERCADO": "Chile (BCS)",
                "PERIODO_ANUAL": "2025-12-31",
                "MONTO_DECLARADO": 150000,
                "FECHA_PAGO": "2025-12-15",
                "TIPO_SOCIEDAD": "A",
            }
        ])
        buffer = io.BytesIO()
        with pd.ExcelWriter(buffer, engine="openpyxl") as writer:
            df.to_excel(writer, index=False)
        buffer.seek(0)

        archivo = SimpleUploadedFile(
            "lote_prueba.xlsx",
            buffer.read(),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        resp = api_client.post(
            "/api/carga_masiva/",
            {"archivo_masivo": archivo},
            format="multipart",
        )

        assert resp.status_code == status.HTTP_201_CREATED
        assert resp.data["creados"] == 1

    def test_carga_masiva_sin_archivo_retorna_400(self, api_client, corredor_user):
        api_client.force_authenticate(user=corredor_user)
        resp = api_client.post("/api/carga_masiva/", {}, format="multipart")
        assert resp.status_code == status.HTTP_400_BAD_REQUEST

    def test_carga_masiva_columnas_faltantes_retorna_400(self, api_client, corredor_user):
        api_client.force_authenticate(user=corredor_user)

        csv_invalido = (
            "rut_empresa,mercado,periodo_anual\n"
            "76123456-0,Chile (BCS),2025-12-31\n"
        ).encode("utf-8")
        archivo = SimpleUploadedFile("columnas_malas.csv", csv_invalido, content_type="text/csv")

        resp = api_client.post(
            "/api/carga_masiva/",
            {"archivo_masivo": archivo},
            format="multipart",
        )
        assert resp.status_code == status.HTTP_400_BAD_REQUEST
        assert CalificacionTributaria.objects.count() == 0

    def test_carga_masiva_conflicto_otro_corredor_retorna_409_y_audita(
        self, api_client, corredor_user, segundo_corredor
    ):
        api_client.force_authenticate(user=corredor_user)
        csv_a = (
            "rut_emisor,razon_social,mercado,periodo_anual,monto_declarado,fecha_pago\n"
            "76123456-0,Inversiones Cordillera SpA,Chile (BCS),2025-12-31,250000,2025-12-15\n"
        ).encode("utf-8")
        resp_a = api_client.post(
            "/api/carga_masiva/",
            {"archivo_masivo": SimpleUploadedFile("a.csv", csv_a, content_type="text/csv")},
            format="multipart",
        )
        assert resp_a.status_code == status.HTTP_201_CREATED

        api_client.force_authenticate(user=segundo_corredor)
        csv_b = (
            "rut_emisor,razon_social,mercado,periodo_anual,monto_declarado,fecha_pago\n"
            "76123456-0,Inversiones Cordillera SpA,Chile (BCS),2025-12-31,310000,2025-12-15\n"
            "77889911-6,Retail Sur Limitada,Chile (BCS),2025-12-31,95000,2025-12-15\n"
        ).encode("utf-8")
        resp_b = api_client.post(
            "/api/carga_masiva/",
            {"archivo_masivo": SimpleUploadedFile("b.csv", csv_b, content_type="text/csv")},
            format="multipart",
        )

        assert resp_b.status_code == status.HTTP_409_CONFLICT
        assert resp_b.data.get("bloqueado") is True
        assert not CalificacionTributaria.objects.filter(id_empresa__rut="77889911-6").exists()
        assert LogAuditoria.objects.filter(
            id_usuario=segundo_corredor, accion_realizada="CARGA_MASIVA_BLOQUEADA"
        ).exists()


@pytest.mark.django_db
class TestAdminRBACBitacoraYRespaldos:
    def test_corredor_no_puede_acceder_a_endpoints_admin(self, api_client, corredor_user):
        api_client.force_authenticate(user=corredor_user)

        assert api_client.get("/api/admin/usuarios/").status_code == status.HTTP_403_FORBIDDEN
        assert api_client.get("/api/admin/bitacora/").status_code == status.HTTP_403_FORBIDDEN
        assert api_client.get("/api/admin/respaldos/").status_code == status.HTTP_403_FORBIDDEN

    def test_admin_puede_listar_usuarios_y_exportar_bitacora_csv(self, api_client, admin_user):
        api_client.force_authenticate(user=admin_user)

        resp_users = api_client.get("/api/admin/usuarios/")
        assert resp_users.status_code == status.HTTP_200_OK

        resp_csv = api_client.get("/api/admin/bitacora/exportar_csv/")
        assert resp_csv.status_code == status.HTTP_200_OK
        assert "text/csv" in resp_csv["Content-Type"]

    def test_admin_depura_respaldos_mayores_a_5_anos(self, api_client, admin_user):
        api_client.force_authenticate(user=admin_user)

        antiguo = RespaldoBD.objects.create(
            id_usuario_admin=admin_user,
            ruta_copia_seguridad="/backups/viejo.dump",
            estado_backup="Completado",
        )
        RespaldoBD.objects.filter(pk=antiguo.pk).update(
            fecha_respaldo=timezone.now() - timedelta(days=6 * 365)
        )

        resp = api_client.delete("/api/admin/respaldos/")
        assert resp.status_code == status.HTTP_200_OK
        assert not RespaldoBD.objects.filter(pk=antiguo.pk).exists()
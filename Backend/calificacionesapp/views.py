# Create your views here.
#Limpieza en los imports de funciones que ya no utilizaremos o no son necesarias para el proyecto los decoradores, make_password etc
import pandas as pd
import re
from datetime import timedelta, datetime
import csv
import hashlib
#Django
from django.http import HttpResponse
from django.db.models import Q

from django.shortcuts import get_object_or_404
from django.db import transaction, IntegrityError
from django.core.exceptions import ValidationError
from django.utils import timezone
from django.middleware.csrf import get_token

# Django REST Framework & JWT
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework import status, serializers
from rest_framework.permissions import AllowAny, IsAuthenticated, BasePermission
from rest_framework.authentication import BaseAuthentication, SessionAuthentication
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework.parsers import MultiPartParser, FormParser
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError
from rest_framework.pagination import PageNumberPagination
from rest_framework.throttling import ScopedRateThrottle
from django.contrib.auth.password_validation import validate_password

# Modelos NUAM
from .models import (CorredorAnalista, CalificacionTributaria, 
    LogAuditoria, DocumentoFuente, CertificadoPDF, ArchivoMasivo, 
    RolRBAC, RespaldoBD, Usuario, Empresa,TokenRecuperacion,
)

import unicodedata
from .serializers import LoginSerializer
from .calculo import CalculadoraTributaria
from .validators import MERCADOS_VALIDOS, error_identificador_emisor, celda_csv_segura
from .token_password import generar_token_recuperacion, minutos_expiracion_token


#Creamos un BasePermission para evitar que cualquier usuario autenticado o IsAuthenticated no pueda acceder a funciones de admin
#Reforzamos el acceso por roles y ademas identificamos quien es admin y quien es corredor con relacion a los permisos 
class EsAdministrador(BasePermission):
    def has_permission(self, request, view):
        user = request.user

        if not user or not user.is_authenticated:
            return False

        if user.is_superuser or user.is_staff:
            return True

        # Validación directa usando tu FK id_rol y la tabla RolRBAC
        if user.id_rol and user.id_rol.nombre_rol:
            nombre = user.id_rol.nombre_rol.strip().lower()
            return 'admin' in nombre or 'administrador' in nombre

        return False

class EsCorredorAnalista(BasePermission):

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated:
            return False

        rol_nombre = (
            user.id_rol.nombre_rol.strip().lower()
            if getattr(user, 'id_rol', None) and getattr(user.id_rol, 'nombre_rol', None)
            else ''
        )
        es_admin = (
            getattr(user, 'is_superuser', False)
            or getattr(user, 'is_staff', False)
            or getattr(user, 'administrador', None) is not None
            or 'admin' in rol_nombre
            or 'administrador' in rol_nombre
        )
        if es_admin:
            return False

        tiene_perfil_corredor = getattr(user, 'corredoranalista', None) is not None
        es_rol_corredor = 'corredor' in rol_nombre or 'analista' in rol_nombre

        return tiene_perfil_corredor or es_rol_corredor

#Se le agregaron los IsAuthenticated a las clases que debeian estar resguardas donde el usuario siempre deberia de loguearse
# Se eliminan los Def ya que estos renderizan a vistas html en Django y estamos trabajando con React para las interfaces 

#API LOGICA
class SessionJWTAuthentication(BaseAuthentication):
    #Autentica la petición usando el JWT almacenado en la Sesión de Django (request.session).
    #Aplica enforce_csrf obligatoriamente al usar sesión de servidor.
    def authenticate(self, request):
        access = request.session.get('access')
        refresh = request.session.get('refresh')

        if not access and not refresh:
            return None

        if not access or not refresh:
            request.session.flush()
            raise AuthenticationFailed("Sesión expirada. Inicia sesión nuevamente.")

        # Exigir validación CSRF al autenticar por sesión
        SessionAuthentication().enforce_csrf(request)

        jwt_auth = JWTAuthentication()

        try:
            validated_token = jwt_auth.get_validated_token(access)
        except (TokenError, InvalidToken):
            try:
                serializer = TokenRefreshSerializer(data={"refresh": refresh})
                serializer.is_valid(raise_exception=True)
                nuevos_tokens = serializer.validated_data

                access = nuevos_tokens["access"]
                request.session["access"] = access

                if "refresh" in nuevos_tokens:
                    request.session["refresh"] = nuevos_tokens["refresh"]

                validated_token = jwt_auth.get_validated_token(access)
            except Exception:
                request.session.flush()
                raise AuthenticationFailed("Tu sesión ha expirado. Inicia sesión nuevamente.")

        try:
            usuario = jwt_auth.get_user(validated_token)
            if not usuario.is_active or not getattr(usuario, "estado_cuenta", True):
                request.session.flush()
                raise AuthenticationFailed("Usuario desactivado.")
        except AuthenticationFailed:
            request.session.flush()
            raise

        return (usuario, validated_token)

class LoginAPIView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'login'

    def post(self, request):
        serializer = LoginSerializer(data=request.data, context={'request': request})
        
        # Procesar validación atrapando el error para asignar el status HTTP correcto.
        try:
            serializer.is_valid(raise_exception=True)
        except serializers.ValidationError as exc:
            error_detail = exc.detail
            mensaje = error_detail.get("error", [None])[0] if isinstance(error_detail, dict) and "error" in error_detail else str(error_detail)

            # Si son credenciales erróneas o cuenta inactiva -> 401 Unauthorized
            if mensaje == "Credenciales inválidas.":
                return Response(error_detail, status=status.HTTP_401_UNAUTHORIZED)
            
            # Si es problema de formato, vacíos o longitud insuficiente da error.
            return Response(error_detail, status=status.HTTP_400_BAD_REQUEST)

        usuario = serializer.validated_data['user']
        usuario.last_login = timezone.now()
        usuario.save(update_fields=['last_login'])

        role_name = getattr(usuario.id_rol, "nombre_rol", "").strip().lower() if getattr(usuario, "id_rol", None) else ""
        es_admin = "admin" in role_name or getattr(usuario, 'is_superuser', False) or hasattr(usuario, "administrador")

        # Vigencia máxima de la sesión según el rol.
        duracion_sesion = timedelta(hours=6) if es_admin else timedelta(hours=8)

        # Generar par de tokens JWT
        refresh = RefreshToken.for_user(usuario)
        refresh.set_exp(lifetime=duracion_sesion)
        access_token = str(refresh.access_token)
        refresh_token = str(refresh)

        user_id = getattr(usuario, 'id_usuario', None) or getattr(usuario, 'id', None)

        request.session.cycle_key()
        request.session["access"] = access_token
        request.session["refresh"] = refresh_token
        request.session["user_id"] = user_id
        # La cookie de sesión dura lo mismo que el refresh 
        request.session.set_expiry(int(duracion_sesion.total_seconds()))
        
        get_token(request)

        corredor = getattr(usuario, 'corredoranalista', None)
        if not corredor and user_id:
            corredor = CorredorAnalista.objects.filter(id_usuario=user_id).first()

        codigo_corredor = corredor.codigo_corredor if corredor else None

        return Response({
            "mensaje": "Inicio de sesión exitoso.",
            "access": access_token,
            "refresh": refresh_token,
            "usuario": {
                "id": user_id,
                "nombre": getattr(usuario, 'nombre', getattr(usuario, 'username', 'User')),
                "email_inst": getattr(usuario, 'email_inst', getattr(usuario, 'email', '')),
                "es_admin": es_admin,
                "codigo_corredor":codigo_corredor,
            },
            "expira_en_segundos": int(duracion_sesion.total_seconds()),
        }, status=status.HTTP_200_OK)

class LogoutAPIView(APIView):
    authentication_classes = [SessionJWTAuthentication]
    permission_classes = [AllowAny]

    def post(self, request):
        # Intentar revocar la sesión de renovación guardada en la sesión
        refresh_token = request.session.get('refresh')
        sesion_revocada = False
        sesion_vencida = False

        if refresh_token:
            try:
                token = RefreshToken(refresh_token)
                token.blacklist()  # Anula el token de renovación en el servidor
                sesion_revocada = True
            except TokenError:
                # La sesión ya había vencido o ya no era válida; igual se cierra
                sesion_vencida = True
            except Exception as e:
                print(f"Aviso al cerrar sesión (renovación): {e}")
                sesion_vencida = True

        # Elimina la sesión de la base de datos de Django y limpia la cookie sessionid
        request.session.flush()

        return Response(
            {
                "mensaje": "Sesión cerrada correctamente.",
                "sesion_revocada": sesion_revocada,
                "sesion_vencida": sesion_vencida,
            },
            status=status.HTTP_200_OK,
        )

# Vista publica para los usuarios(Corredores que olvidaron su contraseña)
class SolicitarRecuperacionAPIView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'recuperacion'

    def post(self, request):
        email = request.data.get('email', '').strip() or request.data.get('email_inst', '').strip()

        if not email:
            return Response({'error': 'Por favor, ingresa tu correo institucional.'}, status=status.HTTP_400_BAD_REQUEST)

        usuario = Usuario.objects.filter(email_inst__iexact=email).first()

        if usuario:
            # Validar si el usuario tiene rol de Administrador o es Superusuario
            role_name = getattr(usuario.id_rol, "nombre_rol", "").strip().lower() if getattr(usuario, "id_rol", None) else ""
            es_admin = "admin" in role_name or usuario.is_superuser or hasattr(usuario, "administrador")

            # Los administradores no pueden solicitar reset automático.
            # Se responde igual que a cualquier correo.
            # y el intento queda registrado en la bitácora para el Administrador.
            if es_admin:
                LogAuditoria.objects.create(
                    id_usuario=usuario,
                    id_calificacion=None,
                    accion_realizada="RESET_ADMIN_BLOQUEADO",
                    tipo_archivo="SISTEMA",
                    detalle_cambio_calificacion=(
                        f"Intento de restablecimiento sobre cuenta de Administrador {usuario.email_inst}; "
                        f"bloqueado (gestionar con Soporte TI NUAM)."
                    ),
                )
            else:
                usuario.requiere_reset_password = True
                usuario.save(update_fields=['requiere_reset_password'])

                LogAuditoria.objects.create(
                    id_usuario=usuario,
                    id_calificacion=None,
                    accion_realizada="SOLICITUD_RESET_PASSWORD",
                    tipo_archivo="SISTEMA",
                    detalle_cambio_calificacion=f"El usuario {usuario.email_inst} solicitó el restablecimiento de su contraseña."
                )

        return Response({
            'mensaje': 'Si el correo está registrado en NUAM, la solicitud fue enviada al Administrador para la gestión de tu nueva contraseña.'
        }, status=status.HTTP_200_OK)
    
class ConfirmarPasswordTokenAPIView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        token_plano = (
            request.data.get('token') or request.data.get('token_recuperacion') or ''
        ).strip()
        nueva_password = (request.data.get('nueva_password') or '').strip()
        confirmar_password = (request.data.get('confirmar_password') or '').strip()

        if not token_plano or not nueva_password or not confirmar_password:
            return Response(
                {'error': 'Debes ingresar el token, la nueva contraseña y su confirmación.'}, status=status.HTTP_400_BAD_REQUEST)

        if nueva_password != confirmar_password:
            return Response(
                {'error': 'La nueva contraseña y su confirmación no coinciden.'}, status=status.HTTP_400_BAD_REQUEST)

        if len(nueva_password) < 12:
            return Response(
                {'error': 'La nueva contraseña debe tener al menos 12 caracteres.'}, status=status.HTTP_400_BAD_REQUEST)

        token_hash = hashlib.sha256(token_plano.encode('utf-8')).hexdigest()
        registro_token = (
            TokenRecuperacion.objects.select_related('id_usuario', 'id_usuario__id_rol')
            .filter(token_hash=token_hash)
            .first()
        )

        if not registro_token or registro_token.usado:
            return Response(
                {'error': 'El token de recuperación es inválido o ya fue utilizado.'}, status=status.HTTP_400_BAD_REQUEST)

        if timezone.now() >= registro_token.expiracion:
            return Response(
                {'error': 'El token de recuperación ha expirado (15 minutos). Solicita uno nuevo.'}, status=status.HTTP_400_BAD_REQUEST)

        usuario = registro_token.id_usuario
        if not usuario.estado_cuenta:
            return Response(
                {'error': 'La cuenta se encuentra inactiva. Contacta al Administrador.'}, status=status.HTTP_403_FORBIDDEN)

        rol_nombre = (
            getattr(getattr(usuario, 'id_rol', None), 'nombre_rol', '') or ''
        ).lower()
        es_admin_target = (
            getattr(usuario, 'is_superuser', False)
            or getattr(usuario, 'administrador', None) is not None
            or 'admin' in rol_nombre
        )
        if es_admin_target:
            return Response(
                {'error': 'Las cuentas de Administrador no pueden restablecer contraseña por este medio.'}, status=status.HTTP_403_FORBIDDEN)

        clave_minuscula = nueva_password.lower()
        partes_nombre = [p.lower() for p in (usuario.nombre or '').split() if len(p) >= 3]
        for parte in partes_nombre:
            if parte in clave_minuscula:
                return Response(
                    {'error': 'La nueva contraseña no puede contener partes de tu nombre o apellido.'}, status=status.HTTP_400_BAD_REQUEST)

        usuario_email = (usuario.email_inst or '').split('@')[0].lower()
        if len(usuario_email) >= 3 and usuario_email in clave_minuscula:
            return Response(
                {'error': 'La nueva contraseña no puede contener tu nombre de usuario del correo.'}, status=status.HTTP_400_BAD_REQUEST)

        # Validadores nativos de Django (AUTH_PASSWORD_VALIDATORS): rechaza contraseñas comunes/filtradas,
        # solo numéricas o muy parecidas a los datos del usuario.
        try:
            validate_password(nueva_password, user=usuario)
        except ValidationError:
            return Response(
                {'error': 'La contraseña es demasiado común o predecible. Elige una frase más larga y única.'},
                status=status.HTTP_400_BAD_REQUEST)

        try:
            with transaction.atomic():
                usuario.set_password(nueva_password)
                usuario.requiere_reset_password = False
                usuario.save(update_fields=['password', 'requiere_reset_password'])

                registro_token.usado = True
                registro_token.save(update_fields=['usado'])

                LogAuditoria.objects.create(
                    id_usuario=usuario,
                    id_calificacion=None,
                    accion_realizada='CONFIRMAR_PASSWORD_TOKEN',
                    tipo_archivo='SISTEMA',
                    detalle_cambio_calificacion=(
                        f'Contraseña configurada/restablecida mediante token para {usuario.email_inst}.'),
                )
                return Response(
                    {'mensaje': 'Contraseña actualizada correctamente. Ya puedes iniciar sesión.'},status=status.HTTP_200_OK)
        except Exception as e:
            print(f'Error al confirmar contraseña con token: {e}')
            return Response(
                {'error': 'No se pudo actualizar la contraseña.'},status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        
class CalificacionAPIView(APIView):

    authentication_classes = [SessionJWTAuthentication]
    permission_classes = [IsAuthenticated, EsCorredorAnalista]

    def get(self, request):
        # Es buena práctica agregar el select_related correcto para optimizar la consulta
        calificaciones = (CalificacionTributaria.objects.select_related
        ('id_empresa', 'id_documento').filter(id_usuario_corredor=request.user).order_by('-fecha_registro'))

        calificacion_datos = []

        for calificacion in calificaciones:
            calificacion_datos.append({
                'id_calificacion': calificacion.id_calificacion,
                'rut_emisor': calificacion.id_empresa.rut,            
                'razon_social': calificacion.id_empresa.razon_social, 
                'mercado': calificacion.id_empresa.mercado,           
                'periodo_anual': calificacion.periodo_anual,
                'monto_declarado': calificacion.monto_declarado,
                'factor_calculado': calificacion.factor_calculado,
                'fuente': calificacion.id_documento.tipo_fuente,      
                'informacion_verificada': calificacion.informacion_verificada,
                'detalles_calificacion': calificacion.detalles_calificacion or '',
                'folio_certificado': (CertificadoPDF.objects.filter(id_documento=calificacion.id_documento).values_list('folio_certificado', flat=True).first() or 'SIN-FOLIO'),
                'fecha_registro': calificacion.fecha_registro.isoformat() if calificacion.fecha_registro else None,#Traer el formato de la fecha de creacion de la calificacion de manera automatica

            })
        return Response(calificacion_datos, status=status.HTTP_200_OK)
    
    def post(self,request):
        rut_emisor = request.data.get('rut_emisor')
        razon_social = request.data.get('razon_social')
        mercado = request.data.get('mercado')
        periodo_anual = request.data.get('periodo_anual')
        monto_declarado = request.data.get('monto_declarado')
        factor_calculado = request.data.get('factor_calculado')
        fuente = (request.data.get('fuente') or '').strip() or 'Certificado PDF'
        # NUEVO: prefijo del nombre del documento según su tipo (DJ 1948 o Certificado PDF)
        prefijo_documento = 'DJ1948' if 'declaraci' in fuente.lower() else 'Certificado'
        tipo_calificacion = (request.data.get('tipo_calificacion') or '').strip() or 'Certificado PDF'
        detalles_calificacion = str(request.data.get('detalles_calificacion') or '').strip()# funcion de str para dejar el campo limpio en caso de que algun paramentro este vacio
        folio_certificado = str(request.data.get('folio_certificado') or '').strip()
        #Esto es para la bitacora del administrador
        
        accion_realizada = 'CREAR_CALIFICACION'
        tipo_archivo = 'DJ1948' if 'declaraci' in fuente.lower() else 'PDF'
        detalle_cambio_calificacion = f"Ingreso manual para empresa {rut_emisor}"
        

        # Validación de campos obligatorios básicos
        if not rut_emisor or not razon_social or not mercado or not periodo_anual or not monto_declarado:
            return Response({'error': 'Los campos son obligatorios no pueden estar vacios'},status=status.HTTP_400_BAD_REQUEST)

        rut_limpio = str(rut_emisor or '').strip()
        razon_limpia = str(razon_social or '').strip()

        if not re.match(r'^(?=[0-9\-kK]{7,15}$)[0-9\-]+-?[kK]?$', rut_limpio):
            return Response(
                {'error': 'RUT o ID de emisor inválido.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if mercado not in MERCADOS_VALIDOS:
            return Response(
                {'error': 'Mercado inválido. Usa Chile (BCS), Perú (BVL) o Colombia (BVC).'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        error_rut = error_identificador_emisor(rut_limpio, mercado)
        if error_rut:
            return Response({'error': error_rut}, status=status.HTTP_400_BAD_REQUEST)

        if not re.match(r'^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9\s.,&\-()]{3,150}$', razon_limpia):
            return Response(
                {'error': 'La razón social contiene caracteres no permitidos o es muy corta.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        rut_emisor = rut_limpio
        razon_social = razon_limpia
        
        # Validar formato del período anual (YYYYMMDD de 8 dígitos)
        if periodo_anual:
            try:
                fecha_obj = datetime.strptime(str(periodo_anual), '%Y-%m-%d').date()
                anio_actual = datetime.now().year

                # En esta funcion se pueden agregar calificaciones con años antiguos dejando un margen al 2010 caso de que quieran migrar calificaciones mas antiguas 
                #el margen se puede ajustar dependiendo de lo que solicite la Institucion y ademas refactorizar por fechas para futura mejora
                if not (2010 <= fecha_obj.year <= anio_actual): 
                    return Response({
                        'error': f'El año ingresado es demasiado lejano. Por favor, ingresa una fecha adecuada para nuestro siglo estamos en el {anio_actual}.'
                    }, status=status.HTTP_400_BAD_REQUEST)

            except ValueError:
                return Response({
                    'error':'La fecha debe tener formato YYYY-MM-DD'
                },status=status.HTTP_400_BAD_REQUEST)

        match_fecha_pago = re.search(
            r'(?:^|\|)\s*fecha(?:[_\s]+de)?[_\s]+pago\s*:\s*([^|]+)',
            detalles_calificacion,
            re.IGNORECASE,
        )

        fecha_pago_str = match_fecha_pago.group(1).strip() if match_fecha_pago else ''
        if not fecha_pago_str:
            return Response({
                'error': 'La fecha de pago es obligatoria y debe tener formato YYYY-MM-DD.'
            }, status=status.HTTP_400_BAD_REQUEST)
        try:
            fecha_pago_obj = datetime.strptime(fecha_pago_str, '%Y-%m-%d').date()
            anio_actual = datetime.now().year
            if not (2010 <= fecha_pago_obj.year <= anio_actual):
                return Response({
                    'error': f'El año de fecha de pago debe estar entre 2010 y {anio_actual}.'
                }, status=status.HTTP_400_BAD_REQUEST)
        except ValueError:
            return Response({
                'error': 'La fecha de pago debe tener formato YYYY-MM-DD'
            }, status=status.HTTP_400_BAD_REQUEST)
                    
        if detalles_calificacion:# Al ser opcional y si viene vacia se deja la validacion en caso de que no traiga un dato a diferencia de la fecha que si es obligatoria
            match_tipo_sociedad = re.search(
                r'(?:^|\|)\s*tipo(?:[_\s]+de)?[_\s]+sociedad\s*:\s*([^|]+)',
                detalles_calificacion,
                re.IGNORECASE,
            )
            if match_tipo_sociedad:
                tipo_sociedad_str = match_tipo_sociedad.group(1).strip().upper()
                if tipo_sociedad_str and tipo_sociedad_str not in ('A', 'C'):
                    return Response({
                        'error': 'El tipo de sociedad solo puede ser A o C.'
                    }, status=status.HTTP_400_BAD_REQUEST)

        # Validar que el monto declarado sea un número válido y mayor a cero y que no pase de 1 
        try:
            monto_dec = CalculadoraTributaria.validar_monto(monto_declarado)
            factor_dec = CalculadoraTributaria.resolver_factor(
                monto_declarado_raw=monto_dec,
                factor_raw=factor_calculado,
                suma_montos_raw=request.data.get('suma_montos'),
            )
        except ValueError as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

        if len(folio_certificado) > 50:#Este condicional es para el folio este sera opcional debido a que un certificado puede venir con o sin folio pero ayuda a agilizar la auditoria de cualquier calificacion manual si se necesita revision del documento traspasado y mide la cantidad de caracteres
            return Response(
                {'error': 'El folio del certificado no puede superar los 50 caracteres.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        folio_certificado = folio_certificado if folio_certificado else 'SIN-FOLIO'

        # Si el corredor ya tuvo esta calificación (mismo emisor y período) y la
        # eliminó, no se puede volver a ingresar ni reactivar con un nuevo envío.
        # Solo se actualiza cuando existe una calificación ACTIVA propia ver más abajo.
        historico_propio = (
            CalificacionTributaria.objects
            .filter(
                id_empresa__rut=rut_emisor,
                periodo_anual=fecha_obj,
                id_usuario_corredor=request.user,
                informacion_verificada=False,
            )
            .order_by('-fecha_registro')
            .first()
        )
        if historico_propio and not CalificacionTributaria.objects.filter(
            id_empresa__rut=rut_emisor,
            periodo_anual=fecha_obj,
            id_usuario_corredor=request.user,
            informacion_verificada=True,
        ).exists():
            LogAuditoria.objects.create(
                id_usuario=request.user,
                id_calificacion=historico_propio,
                accion_realizada='INGRESO_HISTORICO_BLOQUEADO',
                tipo_archivo=tipo_archivo,
                detalle_cambio_calificacion=(
                    f"Reingreso bloqueado: la calificación #{historico_propio.id_calificacion} "
                    f"({rut_emisor}, {fecha_obj.isoformat()}) está eliminada (Histórico SII)."
                ),
            )
            return Response(
                {
                    'error': (
                        f"La calificación de {rut_emisor} para el período {fecha_obj.isoformat()} "
                        f"está eliminada (Histórico SII) y no se puede volver a ingresar ni actualizar."
                    ),
                    'historico': True,
                    'id_calificacion': historico_propio.id_calificacion,
                },
                status=status.HTTP_409_CONFLICT,
            )

        # El ingreso manual solo actualiza calificaciones de origen manual.
        # Si la calificación vigente del corredor vino de una carga masiva (CSV/XLSX), se bloquea
        # se corrige desde Editar (PUT/PATCH), así no se mezcla el origen del registro.
        activa_masiva = (
            CalificacionTributaria.objects
            .select_related('id_documento')
            .filter(
                id_empresa__rut=rut_emisor,
                periodo_anual=fecha_obj,
                id_usuario_corredor=request.user,
                informacion_verificada=True,
                id_documento__archivomasivo__isnull=False,
            )
            .first()
        )
        if activa_masiva:
            LogAuditoria.objects.create(
                id_usuario=request.user,
                id_calificacion=activa_masiva,
                accion_realizada='INGRESO_MANUAL_BLOQUEADO',
                tipo_archivo=tipo_archivo,
                detalle_cambio_calificacion=(
                    f"Ingreso manual bloqueado: la calificación #{activa_masiva.id_calificacion} "
                    f"({rut_emisor}, {fecha_obj.isoformat()}) proviene de la carga masiva "
                    f"{activa_masiva.id_documento.nombre_archivo}."
                )[:1000],
            )
            return Response(
                {
                    'error': (
                        f"La calificación de {rut_emisor} para el período {fecha_obj.isoformat()} "
                        f"proviene de una carga masiva ({activa_masiva.id_documento.nombre_archivo}). "
                        f"Corrígela desde Editar."
                    ),
                    'origen': 'masiva',
                    'id_calificacion': activa_masiva.id_calificacion,
                },
                status=status.HTTP_409_CONFLICT,
            )

        conflicto_externo_post = None

        try:
            with transaction.atomic():
                empresa, _ = Empresa.objects.select_for_update().get_or_create(
                    rut=rut_emisor,
                    defaults={'razon_social': razon_social, 'mercado': mercado},
                )
                if empresa.razon_social != razon_social or empresa.mercado != mercado:
                    empresa.razon_social = razon_social
                    empresa.mercado = mercado
                    empresa.save(update_fields=['razon_social', 'mercado'])

                activas_bloqueadas = list(
                    CalificacionTributaria.objects.select_for_update()
                    .select_related('id_documento')
                    .filter(
                        id_empresa=empresa,
                        periodo_anual=fecha_obj,
                        informacion_verificada=True,
                    )
                )

                conflicto_externo = next(
                    (c for c in activas_bloqueadas if c.id_usuario_corredor_id != request.user.pk),
                    None,
                )
                if conflicto_externo:
                    conflicto_externo_post = conflicto_externo
                    transaction.set_rollback(True)
                else:
                    existente = next(
                        (c for c in activas_bloqueadas if c.id_usuario_corredor_id == request.user.pk),
                        None,
                    )

                    if existente:
                        monto_anterior = existente.monto_declarado
                        factor_anterior = existente.factor_calculado
                        existente.monto_declarado = monto_dec
                        existente.factor_calculado = factor_dec
                        existente.tipo_calificacion = tipo_calificacion
                        existente.detalles_calificacion = detalles_calificacion
                        existente.save(
                            update_fields=[
                                'monto_declarado',
                                'factor_calculado',
                                'tipo_calificacion',
                                'detalles_calificacion',
                            ]
                        )

                        documento = existente.id_documento
                        if documento:
                            documento.tipo_fuente = fuente
                            documento.nombre_archivo = (
                                # CAMBIO: antes era f"Certificado_Manual_..."
                                f"{prefijo_documento}_Manual_{rut_emisor}_{fecha_obj.isoformat()}.pdf"
                            )
                            documento.save(update_fields=['tipo_fuente', 'nombre_archivo'])

                            certificado = CertificadoPDF.objects.filter(id_documento=documento).first()
                            if certificado:
                                certificado.folio_certificado = folio_certificado
                                certificado.save(update_fields=['folio_certificado'])
                            else:
                                CertificadoPDF.objects.create(
                                    id_documento=documento,
                                    folio_certificado=folio_certificado,
                                    paginas=1,
                                    ingreso_manual=True,
                                )

                        LogAuditoria.objects.create(
                            id_usuario=request.user,
                            id_calificacion=existente,
                            accion_realizada='ACTUALIZAR_CALIFICACION',
                            tipo_archivo=tipo_archivo[:15],
                            detalle_cambio_calificacion=(
                                f"Calificación #{existente.id_calificacion} actualizada para "
                                f"empresa {rut_emisor} ({fecha_obj.isoformat()}): "
                                f"monto {monto_anterior} -> {monto_dec}, factor {factor_anterior} -> {factor_dec}"
                            ),
                        )
                        return Response(
                            {
                                'mensaje': 'Calificacion actualizada con exito',
                                'id_calificacion': existente.id_calificacion,
                                'actualizada': True,
                            },
                            status=status.HTTP_200_OK,
                        )

                    documento = DocumentoFuente.objects.create(
                        id_usuario_carga=request.user,
                        id_empresa=empresa,
                        # CAMBIO: antes era f"Certificado_Manual_..."
                        nombre_archivo=f"{prefijo_documento}_Manual_{rut_emisor}_{fecha_obj.isoformat()}.pdf",
                        tipo_fuente=fuente,
                        estructura_validada=True
                    )

                    CertificadoPDF.objects.create(
                        id_documento=documento,
                        folio_certificado=folio_certificado,
                        paginas=1,
                        ingreso_manual=True
                    )

                    calificacion = CalificacionTributaria.objects.create(
                        id_documento=documento,
                        id_empresa=empresa,
                        id_usuario_corredor=request.user,
                        periodo_anual=fecha_obj,
                        monto_declarado=monto_dec,
                        factor_calculado=factor_dec,
                        tipo_calificacion=tipo_calificacion,
                        detalles_calificacion=detalles_calificacion,
                        informacion_verificada=True
                    )

                    LogAuditoria.objects.create(
                        id_usuario=request.user,
                        id_calificacion=calificacion,
                        accion_realizada=accion_realizada,
                        tipo_archivo=tipo_archivo[:15],
                        detalle_cambio_calificacion=detalle_cambio_calificacion
                    )

                    return Response(
                        {
                            'mensaje': 'Calificacion creada y guardada con exito',
                            'id_calificacion': calificacion.id_calificacion,
                            'actualizada': False,
                        },
                        status=status.HTTP_201_CREATED,
                    )

            if conflicto_externo_post is not None:
                periodo_str = fecha_obj.strftime('%Y-%m-%d')
                LogAuditoria.objects.create(
                    id_usuario=request.user,
                    id_calificacion=conflicto_externo_post,
                    accion_realizada='CREACION_BLOQUEADA',
                    tipo_archivo=str(tipo_archivo)[:15],
                    detalle_cambio_calificacion=(
                        f"Ingreso bloqueado para empresa {rut_emisor} ({periodo_str}): "
                        f"ya existe calificación activa de otro corredor."
                    ),
                )
                return Response(
                    {
                        'error': (
                            f"Ingreso bloqueado: RUT {rut_emisor} en período {periodo_str} "
                            f"ya está registrada por otro corredor."
                        ),
                        'bloqueado': True,
                    },
                    status=status.HTTP_409_CONFLICT,
                )

        except (ValueError, ValidationError) as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
        
        except IntegrityError as e:
            print(f"Error de integridad en CalificacionAPIView (POST): {e}")
            return Response(
                {'error': 'No se pudo guardar por una restricción de la base de datos.'},
                status=status.HTTP_409_CONFLICT,
            )

        except Exception as e:
            print(f"Error en POST CalificacionAPIView: {e}")
            return Response({'error': 'Ocurrio un error inesperado al guardar la calificacion'},status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        

def filtrar_calificaciones_corredor(request):
    #Filtros del buscador (RUT/razón social, mercado, año y estado), siempre limitados al corredor autenticado.
    calificaciones = (
        CalificacionTributaria.objects.select_related('id_empresa', 'id_documento')
        .filter(id_usuario_corredor=request.user))

    buscador = request.GET.get('buscador')
    mercado = request.GET.get('mercado')
    periodo_anual = request.GET.get('periodo_anual')
    estado = request.GET.get('estado')

    # Filtro por Buscador Razón Social o RUT el corredor podra ingresar cualquiera de los dos parametros y limpiamos cualquier error o espacio por si acaso 
    if buscador:
        buscador_texto = buscador.strip()[:100]
        buscador_lower = ''.join(#Funcion para quitar las tildes y ademas evitar las mayusculas
            c for c in unicodedata.normalize('NFD', buscador_texto.lower())
            if unicodedata.category(c) != 'Mn')
        buscador_rut_limpio = buscador_texto.replace('.', '').replace('-', '')

        if buscador_lower in ('historico sii', 'histórico sii', 'historico', 'histórico', 'eliminadas'):#Busqueda de palabras claves para las calificaciones en estado false o softdelete
            calificaciones = calificaciones.filter(informacion_verificada=False)
        else:
            calificaciones = calificaciones.filter(
                Q(id_empresa__razon_social__icontains=buscador_texto) |
                Q(id_empresa__rut__icontains=buscador_texto) |
                Q(id_empresa__rut__icontains=buscador_rut_limpio))

    # Filtra todos los mercados tributarios de los 3 paises 
    if mercado and mercado.strip() not in ['', 'todos', 'Todos los Mercados']:
        calificaciones = calificaciones.filter(Q(id_empresa__mercado=mercado.strip()))

    # Filtra por periodo anual tributario 
    if periodo_anual and periodo_anual.strip() not in ['', 'todos', 'Todos los Períodos']:
        periodo_str = periodo_anual.strip()
        if periodo_str.isdigit() and len(periodo_str) == 4:
            calificaciones = calificaciones.filter(Q(periodo_anual__year=int(periodo_str)))

    # Filtra todas las calificaciones que han sigo eliminadas.
    if estado:
        estado_limpio = estado.strip().lower()
        if estado_limpio in ('historico sii', 'histórico sii', 'historico', 'histórico', 'eliminadas'):
            calificaciones = calificaciones.filter(informacion_verificada=False)

    return calificaciones

class CalificacionDetalleAPIView(APIView):
    authentication_classes = [SessionJWTAuthentication]
    permission_classes = [IsAuthenticated, EsCorredorAnalista]

    def calificacion_activa(self, calificacion):
        if not calificacion.informacion_verificada:# Funcion para evitar o bloquear que los corredores puedan editar o eliminar nuevamente una calificaciones que ya esta en Historico
            return Response({
                'Error': 'La calificación se encuentra en Histórico SII y no se permiten ediciones o eliminaciones'
            }, status=status.HTTP_400_BAD_REQUEST)

    def get(self, request):
        try:
            calificaciones = filtrar_calificaciones_corredor(request)

            items = list(calificaciones.order_by('-fecha_registro'))
            doc_ids = [item.id_documento_id for item in items if item.id_documento_id]

            folios_por_doc = dict(
                CertificadoPDF.objects.filter(id_documento_id__in=doc_ids)
                .values_list('id_documento_id', 'folio_certificado')
            )
            archivos_por_doc = {
                doc_id: nombre
                for doc_id, nombre in DocumentoFuente.objects.filter(
                    id_documento__in=doc_ids,
                    archivomasivo__isnull=False,
                ).values_list('id_documento', 'nombre_archivo')
            }

            detalle_calificacion = [{
                'id_calificacion': item.id_calificacion,
                'rut_emisor': item.id_empresa.rut,
                'razon_social': item.id_empresa.razon_social,
                'mercado': item.id_empresa.mercado,
                'periodo_anual': str(item.periodo_anual),
                'monto_declarado': item.monto_declarado,
                'factor_calculado': item.factor_calculado,
                'fuente':(getattr(item.id_documento, 'tipo_fuente', None) or item.tipo_calificacion or 'PDF Manual'),
                'informacion_verificada': item.informacion_verificada,
                'detalles_calificacion': item.detalles_calificacion or '',
                'folio_certificado': (None if item.id_documento_id in archivos_por_doc else folios_por_doc.get(item.id_documento_id)),
                'archivo_carga_masiva': archivos_por_doc.get(item.id_documento_id),
                'fecha_registro': item.fecha_registro.isoformat() if item.fecha_registro else None,#Traer el formato de la fecha de creacion de la calificacion de manera automatica

            } for item in items]

            return Response(detalle_calificacion, status=status.HTTP_200_OK)

        except Exception as e:
            print(f"Error en GET CalificacionDetalleAPIView: {e}")
            return Response({"error": "Ocurrió un error inesperado al procesar la consulta."},status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    def _es_registro_carga_masiva(self, calificacion) -> bool:
        doc = getattr(calificacion, 'id_documento', None)
        if not doc:
            return False
        if (getattr(doc, 'archivo_carga_masiva', None) or '').strip():
            return True
        tipo_fuente = (getattr(doc, 'tipo_fuente', None) or '').strip().lower()
        return any(k in tipo_fuente for k in ('csv', 'xlsx', 'masiva'))

    def put(self, request, pk):
        rut_emisor = request.data.get('rut_emisor')
        razon_social = request.data.get('razon_social')
        mercado = request.data.get('mercado')
        periodo_anual = request.data.get('periodo_anual')
        monto_declarado = request.data.get('monto_declarado')
        factor_calculado = request.data.get('factor_calculado')
        tipo_calificacion = request.data.get('tipo_calificacion')
        detalles_calificacion = str(request.data.get('detalles_calificacion') or '').strip()
        folio_certificado = str(request.data.get('folio_certificado') or '').strip()

        if not rut_emisor or not razon_social or not mercado or not periodo_anual or not monto_declarado:
            return Response({'error': 'Faltan campos obligatorios.'}, status=status.HTTP_400_BAD_REQUEST)

        rut_limpio = str(rut_emisor).strip()
        razon_limpia = str(razon_social).strip()

        if not re.match(r'^(?=[0-9\-kK]{7,15}$)[0-9\-]+-?[kK]?$', rut_limpio):
            return Response(
                {'error': 'RUT o ID de emisor inválido.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if mercado not in MERCADOS_VALIDOS:
            return Response(
                {'error': 'Mercado inválido. Usa Chile (BCS), Perú (BVL) o Colombia (BVC).'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        error_rut = error_identificador_emisor(rut_limpio, mercado)
        if error_rut:
            return Response({'error': error_rut}, status=status.HTTP_400_BAD_REQUEST)

        if not re.match(r'^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9\s.,&\-()]{3,150}$', razon_limpia):
            return Response(
                {'error': 'La razón social contiene caracteres no permitidos o es muy corta.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        rut_emisor = rut_limpio
        razon_social = razon_limpia
        anio_actual = datetime.now().year

        try:
            fecha_obj = datetime.strptime(str(periodo_anual).strip(), '%Y-%m-%d').date()
            if not (2010 <= fecha_obj.year <= anio_actual):
                return Response(
                    {
                        'error': (
                            f'El año ingresado es demasiado lejano. Por favor, ingresa una '
                            f'fecha adecuada para nuestro siglo estamos en el {anio_actual}.'
                        )
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
        except ValueError:
            return Response(
                {'error': 'La fecha debe tener formato YYYY-MM-DD'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        match_fecha_pago = re.search(
            r'(?:^|\|)\s*Fecha(?:\s+de)?\s+pago\s*:\s*([^|]+)',
            detalles_calificacion,
            re.IGNORECASE,
        )
        fecha_pago_str = match_fecha_pago.group(1).strip() if match_fecha_pago else ''
        fecha_pago_explicit_raw = str(request.data.get('fecha_pago') or '').strip()
        fecha_pago_efectiva = fecha_pago_str or fecha_pago_explicit_raw

        if fecha_pago_efectiva:
            try:
                fecha_pago_obj = datetime.strptime(fecha_pago_efectiva, '%Y-%m-%d').date()
                if not (2010 <= fecha_pago_obj.year <= anio_actual):
                    return Response(
                        {'error': f'El año de fecha de pago debe estar entre 2010 y {anio_actual}.'},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            except ValueError:
                return Response(
                    {'error': 'La fecha de pago debe tener formato YYYY-MM-DD'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        if detalles_calificacion:
            match_tipo_sociedad = re.search(
                r'(?:^|\|)\s*Tipo\s+(?:de\s+)?sociedad\s*:\s*([^|]+)',
                detalles_calificacion,
                re.IGNORECASE,
            )
            if match_tipo_sociedad:
                tipo_sociedad_str = match_tipo_sociedad.group(1).strip().upper()
                if tipo_sociedad_str and tipo_sociedad_str not in ('A', 'C'):
                    return Response(
                        {'error': 'El tipo de sociedad solo puede ser A o C.'},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

        try:
            monto_dec = CalculadoraTributaria.validar_monto(monto_declarado)
            factor_dec = CalculadoraTributaria.resolver_factor(
                monto_declarado_raw=monto_dec,
                factor_raw=factor_calculado,
                suma_montos_raw=request.data.get('suma_montos'),
            )
        except ValueError as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

        if len(folio_certificado) > 50:
            return Response(
                {'error': 'El folio del certificado no puede superar los 50 caracteres.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            with transaction.atomic():
                calificacion = (
                    CalificacionTributaria.objects.select_for_update()
                    .select_related('id_empresa', 'id_documento')
                    .filter(pk=pk, id_usuario_corredor=request.user)
                    .first()
                )
                if not calificacion:
                    return Response({'error': 'Calificación no encontrada.'}, status=status.HTTP_404_NOT_FOUND)

                validar = self.calificacion_activa(calificacion)
                if validar is not None:
                    return validar

                es_masiva = self._es_registro_carga_masiva(calificacion)
                if not es_masiva and not fecha_pago_efectiva:
                    return Response(
                        {'error': 'La fecha de pago es obligatoria y debe tener formato YYYY-MM-DD.'},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

                empresa = calificacion.id_empresa
                if rut_emisor != empresa.rut:
                    empresa_destino = Empresa.objects.select_for_update().filter(rut=rut_emisor).first()
                    if empresa_destino:
                        empresa = empresa_destino
                    else:
                        compartida = CalificacionTributaria.objects.filter(id_empresa=empresa).exclude(
                            id_usuario_corredor=request.user
                        ).exists()
                        if not compartida:
                            empresa.rut = rut_emisor
                        else:
                            empresa = Empresa.objects.create(
                                rut=rut_emisor,
                                razon_social=razon_social,
                                mercado=mercado,
                            )

                empresa.razon_social = razon_social
                empresa.mercado = mercado
                empresa.save()

                calificacion.id_empresa = empresa
                calificacion.periodo_anual = fecha_obj
                calificacion.monto_declarado = monto_dec
                calificacion.factor_calculado = factor_dec
                calificacion.tipo_calificacion = tipo_calificacion
                calificacion.detalles_calificacion = detalles_calificacion
                calificacion.save()

                # Los registros de carga masiva comparten el documento del archivo, no llevan folio de certificado
                if not es_masiva:
                    folio_final = folio_certificado if folio_certificado else 'SIN-FOLIO'
                    certificado = CertificadoPDF.objects.filter(id_documento=calificacion.id_documento).first()
                    if certificado:
                        certificado.folio_certificado = folio_final
                        certificado.save(update_fields=['folio_certificado'])
                    elif calificacion.id_documento:
                        CertificadoPDF.objects.create(
                            id_documento=calificacion.id_documento,
                            folio_certificado=folio_final,
                            paginas=1,
                            ingreso_manual=True,
                        )

                fuente_doc = (calificacion.id_documento.tipo_fuente if calificacion.id_documento else 'PDF') or 'PDF'
                tipo_archivo = 'DJ1948' if 'declaraci' in fuente_doc.lower() else fuente_doc[:15]
                LogAuditoria.objects.create(
                    id_usuario=request.user,
                    id_calificacion=calificacion,
                    accion_realizada="ACTUALIZAR_CALIFICACION",
                    tipo_archivo=tipo_archivo,
                    detalle_cambio_calificacion=f"Calificación #{calificacion.id_calificacion} actualizada para empresa {rut_emisor}"
                )
                return Response({'mensaje': 'Calificacion actualizada correctamente'}, status=status.HTTP_200_OK)

        except IntegrityError as e:
            print(f"IntegrityError en PUT CalificacionDetalleAPIView: {e}")
            return Response(
                {'error': 'Conflicto de datos al actualizar la calificación (posible duplicado).'},
                status=status.HTTP_409_CONFLICT,
            )
        except Exception as e:
            print(f"Error en PUT CalificacionDetalleAPIView: {e}")
            return Response(
                {'error': 'Error al actualizar la calificacion tributaria'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

    def patch(self, request, pk):
        rut_emisor = request.data.get('rut_emisor')
        razon_social = request.data.get('razon_social')
        mercado = request.data.get('mercado')
        periodo_anual = request.data.get('periodo_anual')
        detalles_calificacion = str(request.data.get('detalles_calificacion') or '').strip()
        folio_certificado = request.data.get('folio_certificado', None)
        anio_actual = datetime.now().year

        campos_texto = ['rut_emisor', 'razon_social', 'mercado', 'periodo_anual']
        for campo in campos_texto:
            if campo in request.data:
                valor = str(request.data.get(campo, '')).strip()
                if not valor:
                    return Response(
                        {'error': f'El campo "{campo}" fue enviado pero no puede estar vacío.'},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

        rut_limpio = None
        if 'rut_emisor' in request.data:
            rut_limpio = str(rut_emisor).strip()
            if not re.match(r'^(?=[0-9\-kK]{7,15}$)[0-9\-]+-?[kK]?$', rut_limpio):
                return Response(
                    {'error': 'RUT o ID de emisor inválido.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            error_rut = error_identificador_emisor(rut_limpio, request.data.get('mercado'))
            if error_rut:
                return Response({'error': error_rut}, status=status.HTTP_400_BAD_REQUEST)

        razon_limpia = None
        if 'razon_social' in request.data:
            razon_limpia = str(razon_social).strip()
            if not re.match(r'^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9\s.,&\-()]{3,150}$', razon_limpia):
                return Response(
                    {'error': 'La razón social contiene caracteres no permitidos o es muy corta.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        fecha_obj = None
        if periodo_anual:
            try:
                fecha_obj = datetime.strptime(str(periodo_anual).strip(), '%Y-%m-%d').date()
                if not (2010 <= fecha_obj.year <= anio_actual):
                    return Response(
                        {
                            'error': (
                                f'El año ingresado es demasiado lejano. Por favor, ingresa una '
                                f'fecha adecuada para nuestro siglo estamos en el {anio_actual}.'
                            )
                        },
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            except ValueError:
                return Response(
                    {'error': 'La fecha debe tener formato YYYY-MM-DD'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        if 'detalles_calificacion' in request.data and detalles_calificacion:
            match_fecha_pago = re.search(
                r'(?:^|\|)\s*Fecha(?:\s+de)?\s+pago\s*:\s*([^|]+)',
                detalles_calificacion,
                re.IGNORECASE,
            )
            fecha_pago_str = match_fecha_pago.group(1).strip() if match_fecha_pago else ''
            if fecha_pago_str:
                try:
                    fecha_pago_obj = datetime.strptime(fecha_pago_str, '%Y-%m-%d').date()
                    if not (2010 <= fecha_pago_obj.year <= anio_actual):
                        return Response(
                            {'error': f'El año de fecha de pago debe estar entre 2010 y {anio_actual}.'},
                            status=status.HTTP_400_BAD_REQUEST,
                        )
                except ValueError:
                    return Response(
                        {'error': 'La fecha de pago debe tener formato YYYY-MM-DD'},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

            match_tipo_sociedad = re.search(
                r'(?:^|\|)\s*Tipo\s+(?:de\s+)?sociedad\s*:\s*([^|]+)',
                detalles_calificacion,
                re.IGNORECASE,
            )
            if match_tipo_sociedad:
                tipo_sociedad_str = match_tipo_sociedad.group(1).strip().upper()
                if tipo_sociedad_str and tipo_sociedad_str not in ('A', 'C'):
                    return Response(
                        {'error': 'El tipo de sociedad solo puede ser A o C.'},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

        monto_declarado = request.data.get('monto_declarado')
        factor_calculado = request.data.get('factor_calculado')
        suma_montos = request.data.get('suma_montos')

        monto_dec = None
        factor_dec = None

        try:
            if monto_declarado is not None:
                monto_dec = CalculadoraTributaria.validar_monto(monto_declarado)
                factor_dec = CalculadoraTributaria.resolver_factor(
                    monto_declarado_raw=monto_dec,
                    factor_raw=factor_calculado,
                    suma_montos_raw=suma_montos,
                )
            elif factor_calculado is not None:
                factor_dec = CalculadoraTributaria.validar_factor(factor_calculado)
        except ValueError as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

        folio_normalizado = None
        if folio_certificado is not None:
            folio = str(folio_certificado).strip()
            if len(folio) > 50:
                return Response(
                    {'error': 'El folio del certificado no puede superar los 50 caracteres.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            folio_normalizado = folio if folio else 'SIN-FOLIO'

        try:
            with transaction.atomic():
                calificacion = (
                    CalificacionTributaria.objects.select_for_update()
                    .select_related('id_empresa', 'id_documento')
                    .filter(pk=pk, id_usuario_corredor=request.user)
                    .first()
                )
                if not calificacion:
                    return Response({'error': 'Calificación no encontrada.'}, status=status.HTTP_404_NOT_FOUND)

                validar = self.calificacion_activa(calificacion)
                if validar is not None:
                    return validar

                es_masiva = self._es_registro_carga_masiva(calificacion)

                empresa = calificacion.id_empresa
                nuevo_rut = rut_limpio if rut_limpio is not None else empresa.rut
                nueva_razon = razon_limpia if razon_limpia is not None else empresa.razon_social
                nuevo_mercado = mercado.strip() if mercado else empresa.mercado

                if nuevo_rut != empresa.rut:
                    empresa_destino = Empresa.objects.select_for_update().filter(rut=nuevo_rut).first()
                    if empresa_destino:
                        empresa = empresa_destino
                    else:
                        compartida = CalificacionTributaria.objects.filter(id_empresa=empresa).exclude(
                            id_usuario_corredor=request.user
                        ).exists()
                        if not compartida:
                            empresa.rut = nuevo_rut
                        else:
                            empresa = Empresa.objects.create(
                                rut=nuevo_rut,
                                razon_social=nueva_razon,
                                mercado=nuevo_mercado,
                            )

                empresa.razon_social = nueva_razon
                empresa.mercado = nuevo_mercado
                empresa.save()
                calificacion.id_empresa = empresa

                if fecha_obj is not None:
                    calificacion.periodo_anual = fecha_obj

                if monto_dec is not None:
                    calificacion.monto_declarado = monto_dec
                if factor_dec is not None:
                    calificacion.factor_calculado = factor_dec

                if 'tipo_calificacion' in request.data:
                    calificacion.tipo_calificacion = request.data.get('tipo_calificacion')

                if 'detalles_calificacion' in request.data:
                    calificacion.detalles_calificacion = detalles_calificacion

                calificacion.save()

                # Los registros de carga masiva comparten el documento del archivo, no llevan folio de certificado
                if folio_normalizado is not None and not es_masiva:
                    cert = CertificadoPDF.objects.filter(id_documento=calificacion.id_documento).first()
                    if cert:
                        cert.folio_certificado = folio_normalizado
                        cert.save(update_fields=['folio_certificado'])
                    elif calificacion.id_documento:
                        CertificadoPDF.objects.create(
                            id_documento=calificacion.id_documento,
                            folio_certificado=folio_normalizado,
                            paginas=1,
                            ingreso_manual=True,
                        )

                fuente_doc = (calificacion.id_documento.tipo_fuente if calificacion.id_documento else 'PDF') or 'PDF'
                tipo_archivo = 'DJ1948' if 'declaraci' in fuente_doc.lower() else fuente_doc[:15]
                LogAuditoria.objects.create(
                    id_usuario=request.user,
                    id_calificacion=calificacion,
                    accion_realizada="ACTUALIZAR_PARCIAL_CALIFICACION",
                    tipo_archivo=tipo_archivo,
                    detalle_cambio_calificacion=f"Calificación #{calificacion.id_calificacion} actualizada parcialmente"
                )
                return Response({'mensaje': 'Actualizado parcialmente correctamente'}, status=status.HTTP_200_OK)
        except IntegrityError as e:
            print(f"IntegrityError en PATCH CalificacionDetalleAPIView: {e}")
            return Response(
                {'error': 'Conflicto de datos al actualizar la calificación (posible duplicado).'},
                status=status.HTTP_409_CONFLICT,
            )
        except Exception as e:
            print(f"Error en PATCH calificación: {e}")
            return Response(
                {'error': 'Ocurrió un error al actualizar parcialmente la calificación tributaria.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

    def delete(self, request, pk):
        # Buscamos la calificación o devuelve 404 si no existe
        calificacion = get_object_or_404(CalificacionTributaria, pk=pk, id_usuario_corredor=request.user)
        validar = self.calificacion_activa(calificacion)# Funcion para evitar o bloquear que los corredores puedan editar o eliminar nuevamente una calificaciones que ya se elimino
        if validar is not None:
            return validar

        try:
            with transaction.atomic():
                # Aplicamos el SoftDelete (cambio a estado lógico)
                calificacion.informacion_verificada = False
                calificacion.save()

                fuente_doc = (calificacion.id_documento.tipo_fuente if calificacion.id_documento else 'PDF') or 'PDF'
                tipo_archivo = 'DJ1948' if 'declaraci' in fuente_doc.lower() else fuente_doc[:15]

                # Registramos la acción en la bitácora de auditoría inmutable
                LogAuditoria.objects.create(
                    id_usuario=request.user,
                    id_calificacion=calificacion,
                    accion_realizada="SOFT_DELETE",
                    tipo_archivo=tipo_archivo,
                    detalle_cambio_calificacion=f"Borrado lógico aplicado al registro #{calificacion.id_calificacion} (Preservado para el SII)"
                )

                return Response({'mensaje': 'Calificación dada de baja lógicamente con éxito.'}, status=status.HTTP_200_OK)
        except Exception as e:
            print(f"Error en Delete calificacion: {e}")
            return Response({'error': 'No se pudo realizar el borrado logico de las calificaciones'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

class ExportarCalificacionesCSVAPIView(APIView):
    #El corredor descarga sus calificaciones esten eliminadas o no aplicando los mismos
    #filtros del buscador (?buscador=&mercado=&periodo_anual=2024&estado=historico). Solo vera calificaciones propias.
    authentication_classes = [SessionJWTAuthentication]
    permission_classes = [IsAuthenticated, EsCorredorAnalista]

    def get(self, request):
        try:
            calificaciones = filtrar_calificaciones_corredor(request).order_by('-periodo_anual', '-fecha_registro')

            response = HttpResponse(content_type='text/csv; charset=utf-8-sig')
            response['Content-Disposition'] = (
                f'attachment; filename="Calificaciones_NUAM_{datetime.now().strftime("%Y%m%d_%H%M%S")}.csv"'
            )
            response.write('\ufeff')
            writer = csv.writer(response)
            writer.writerow([
                'ID', 'RUT EMISOR', 'RAZON SOCIAL', 'MERCADO', 'PERIODO ANUAL', 'MONTO DECLARADO',
                'FACTOR CALCULADO', 'FUENTE', 'ESTADO', 'DETALLES', 'FECHA REGISTRO',
            ])
            for c in calificaciones:
                writer.writerow([celda_csv_segura(v) for v in (
                    c.id_calificacion,
                    c.id_empresa.rut,
                    c.id_empresa.razon_social,
                    c.id_empresa.mercado,
                    c.periodo_anual.isoformat(),
                    c.monto_declarado,
                    c.factor_calculado,
                    getattr(c.id_documento, 'tipo_fuente', '') or c.tipo_calificacion,
                    'Activa' if c.informacion_verificada else 'Histórico SII',
                    c.detalles_calificacion or '',
                    timezone.localtime(c.fecha_registro).strftime("%Y-%m-%d %H:%M") if c.fecha_registro else '',
                )])

            LogAuditoria.objects.create(
                id_usuario=request.user,
                id_calificacion=None,
                accion_realizada='EXPORTAR_CALIFICACIONES',
                tipo_archivo='CSV',
                detalle_cambio_calificacion=(
                    f"Exportación CSV de {calificaciones.count()} calificación(es) propias "
                    f"(filtros: {request.GET.urlencode() or 'ninguno'})."
                )[:1000],
            )
            return response
        except Exception as e:
            print(f"Error exportando calificaciones: {e}")
            return Response({'error': 'No se pudo generar el CSV de calificaciones.'},
                            status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class CargaMasivaAPIView(APIView):
    authentication_classes = [SessionJWTAuthentication]
    permission_classes = [IsAuthenticated, EsCorredorAnalista]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request):
        archivo = request.FILES.get('archivo_masivo')
        if not archivo:
            return Response({'error': 'No se proporcionó ningún archivo.'}, status=status.HTTP_400_BAD_REQUEST)

        nombre_archivo = archivo.name
        extension = nombre_archivo.split('.')[-1].lower() if '.' in nombre_archivo else ''
        if extension not in ['csv', 'xlsx']:
            return Response({'error': 'Formato no soportado. Usa CSV o XLSX.'}, status=status.HTTP_400_BAD_REQUEST)

        if archivo.size > 25 * 1024 * 1024:
            return Response({'error': 'El archivo supera el límite máximo de 25MB.'}, status=status.HTTP_400_BAD_REQUEST)

        es_preview = str(
            request.data.get('preview', request.query_params.get('preview', ''))
        ).strip().lower() in ('true', '1', 'yes', 'on')

        tipo_sociedad_req = str(request.data.get('tipo_sociedad') or '').strip().upper()
        fecha_pago_req = str(request.data.get('fecha_pago') or '').strip()
        observaciones_req = str(
            request.data.get('observaciones') or request.data.get('detalles_calificacion') or ''
        ).strip()

        if tipo_sociedad_req and tipo_sociedad_req not in ('A', 'C'):
            return Response({'error': 'tipo_sociedad debe ser A o C.'}, status=status.HTTP_400_BAD_REQUEST)

        if fecha_pago_req:
            try:
                fecha_pago_req_obj = datetime.strptime(fecha_pago_req, '%Y-%m-%d').date()
                anio_actual = datetime.now().year
                if not (2010 <= fecha_pago_req_obj.year <= anio_actual):
                    return Response(
                        {'error': f'El año de fecha_pago debe estar entre 2010 y {anio_actual}.'},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            except ValueError:
                return Response({'error': 'fecha_pago debe tener formato YYYY-MM-DD.'}, status=status.HTTP_400_BAD_REQUEST)

        if observaciones_req:
            match_tipo_soc_req = re.search(
                r'(?:^|\|)\s*Tipo\s+(?:de\s+)?sociedad\s*:\s*([^|]+)',
                observaciones_req,
                re.IGNORECASE,
            )
            if match_tipo_soc_req:
                tipo_soc_req_str = match_tipo_soc_req.group(1).strip().upper()
                if tipo_soc_req_str and tipo_soc_req_str not in ('A', 'C'):
                    return Response({'error': 'El tipo de sociedad solo puede ser A o C.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            df = pd.read_csv(archivo) if extension == 'csv' else pd.read_excel(archivo)
            df.columns = [str(col).strip().lower() for col in df.columns]

            columnas_requeridas = {'rut_emisor', 'razon_social', 'periodo_anual', 'monto_declarado'}
            faltantes = columnas_requeridas - set(df.columns)
            if faltantes:
                return Response(
                    {'error': f"Faltan columnas requeridas: {', '.join(sorted(faltantes))}."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            df = df.fillna('')
            filas_validas = []
            filas_preview = []
            anio_actual = datetime.now().year

            # Se recorren todas las filas y se juntan sus errores,
            # en vez de cortar en el primero. Así el corredor ve de una vez qué corregir.
            errores_filas = []

            for index, row in df.iterrows():
                fila_nro = index + 1
                rut = str(row.get('rut_emisor', '')).strip()
                razon_social = str(row.get('razon_social', '')).strip()
                mercado = str(row.get('mercado', 'Chile (BCS)')).strip() or 'Chile (BCS)'

                raw_periodo = row.get('periodo_anual', '')
                periodo = raw_periodo.strftime('%Y-%m-%d') if hasattr(raw_periodo, 'strftime') else str(raw_periodo).strip()[:10]
                monto = row.get('monto_declarado', '')

                # Se validan todos los campos de la fila y se anota cada campo malo con su motivo.
                errores_fila = []  # lista de campo y motivo

                # RUT / identificador (formato, mercado, dígito verificador)
                if not rut:
                    errores_fila.append(('rut_emisor', 'es obligatorio.'))
                elif not re.match(r'^(?=[0-9\-kK]{7,15}$)[0-9\-]+-?[kK]?$', rut):
                    errores_fila.append(('rut_emisor', 'formato inválido (no se permiten puntos).'))

                if mercado not in MERCADOS_VALIDOS:
                    errores_fila.append(('mercado', 'inválido. Usa Chile (BCS), Perú (BVL) o Colombia (BVC).'))
                elif rut and not any(c == 'rut_emisor' for c, _ in errores_fila):
                    error_rut = error_identificador_emisor(rut, mercado)
                    if error_rut:
                        errores_fila.append(('rut_emisor', error_rut))

                # Razón social
                if not razon_social:
                    errores_fila.append(('razon_social', 'es obligatoria.'))
                elif not re.match(r'^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9\s.,&\-()]{3,150}$', razon_social):
                    errores_fila.append(('razon_social', 'contiene caracteres no permitidos o es muy corta.'))

                # Período
                fecha_obj = None
                if not periodo:
                    errores_fila.append(('periodo_anual', 'es obligatorio (YYYY-MM-DD).'))
                else:
                    try:
                        fecha_obj = datetime.strptime(periodo, '%Y-%m-%d').date()
                        if not (2010 <= fecha_obj.year <= anio_actual):
                            errores_fila.append(('periodo_anual', f'el año debe estar entre 2010 y {anio_actual}.'))
                    except ValueError:
                        errores_fila.append(('periodo_anual', 'debe tener formato YYYY-MM-DD.'))

                # Monto y factor
                monto_dec = factor_dec = None
                if str(monto).strip() == '':
                    errores_fila.append(('monto_declarado', 'es obligatorio.'))
                else:
                    try:
                        monto_dec = CalculadoraTributaria.validar_monto(monto)
                        suma_fila = row.get('suma_montos', None)
                        factor_dec = CalculadoraTributaria.resolver_factor(
                            monto_declarado_raw=monto_dec,
                            suma_montos_raw=suma_fila if suma_fila is not None and str(suma_fila).strip() != '' else None,
                        )
                    except Exception as e:
                        errores_fila.append(('monto_declarado', str(e)))

                # Tipo de sociedad
                raw_tipo_sociedad = row.get('tipo_sociedad', '')
                tipo_sociedad = str(raw_tipo_sociedad).strip().upper() if str(raw_tipo_sociedad).strip() else tipo_sociedad_req
                if tipo_sociedad and tipo_sociedad not in ('A', 'C'):
                    errores_fila.append(('tipo_sociedad', 'debe ser A o C.'))

                # Fecha de pago
                raw_fecha_pago = row.get('fecha_pago', '')
                fecha_pago = (
                    raw_fecha_pago.strftime('%Y-%m-%d')
                    if hasattr(raw_fecha_pago, 'strftime')
                    else (str(raw_fecha_pago).strip()[:10] if str(raw_fecha_pago).strip() else fecha_pago_req)
                )
                if not fecha_pago:
                    errores_fila.append(('fecha_pago', 'es obligatoria (YYYY-MM-DD).'))
                else:
                    try:
                        fecha_pago_obj = datetime.strptime(fecha_pago, '%Y-%m-%d').date()
                        if not (2010 <= fecha_pago_obj.year <= anio_actual):
                            errores_fila.append(('fecha_pago', f'el año debe estar entre 2010 y {anio_actual}.'))
                    except ValueError:
                        errores_fila.append(('fecha_pago', 'debe tener formato YYYY-MM-DD.'))

                # Observaciones (tipo de sociedad escrito dentro de la anotación)
                raw_observaciones = row.get('anotaciones', '')
                observaciones = str(raw_observaciones).strip() if str(raw_observaciones).strip() else observaciones_req
                if observaciones:
                    match_tipo_soc_fila = re.search(
                        r'(?:^|\|)\s*Tipo\s+(?:de\s+)?sociedad\s*:\s*([^|]+)',
                        observaciones,
                        re.IGNORECASE,
                    )
                    if match_tipo_soc_fila:
                        tipo_soc_fila_str = match_tipo_soc_fila.group(1).strip().upper()
                        if tipo_soc_fila_str and tipo_soc_fila_str not in ('A', 'C'):
                            errores_fila.append(('anotaciones', 'el tipo de sociedad indicado solo puede ser A o C.'))

                if errores_fila:
                    errores_filas.append({
                        'fila': fila_nro,
                        'rut_emisor': rut,
                        'periodo_anual': periodo,
                        'campos': [campo for campo, _ in errores_fila],
                        'motivos': [f'{campo}: {motivo}' for campo, motivo in errores_fila],
                    })
                    continue

                partes_detalle = []
                if tipo_sociedad:
                    partes_detalle.append(f"Tipo sociedad: {tipo_sociedad}")
                if fecha_pago:
                    partes_detalle.append(f"Fecha pago: {fecha_pago}")
                if observaciones:
                    partes_detalle.append(f"Observaciones: {observaciones}")
                detalles_calificacion = " | ".join(partes_detalle)

                filas_validas.append({
                    'fila_nro': fila_nro,
                    'rut': rut,
                    'razon_social': razon_social,
                    'mercado': mercado,
                    'fecha_obj': fecha_obj,
                    'monto_num': monto_dec,
                    'factor': factor_dec,
                    'detalles_calificacion': detalles_calificacion,
                })

                factor_float = float(factor_dec)
                filas_preview.append({
                    'rut_emisor': rut,
                    'razon_social': razon_social,
                    'mercado': mercado,
                    'periodo_anual': periodo,
                    'monto_declarado': str(monto).strip(),
                    'tipo_calificacion': 'Carga Masiva',
                    'factor_preview': f"{factor_float:.8f}",
                    'fuera_de_rango': factor_float < 0 or factor_float > 1,
                    'detalle_preview': detalles_calificacion or '—',
                })

            if errores_filas:
                total_errores = len(errores_filas)
                return Response(
                    {
                        'error': (
                            f'El archivo tiene {total_errores} fila(s) con errores. '
                            'Corrígelas y vuelve a subirlo.'
                        ),
                        # Una entrada por fila: {fila, rut_emisor, periodo_anual, campos, motivos}
                        'errores_filas': errores_filas[:100],  # tope para no devolver respuestas gigantes
                        'total_errores': total_errores,
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

            if es_preview:
                return Response({'preview': filas_preview, 'total': len(filas_preview)}, status=status.HTTP_200_OK)

            if not filas_validas:
                return Response({'error': 'El archivo no contiene filas válidas.'}, status=status.HTTP_400_BAD_REQUEST)

            nombre_usuario = (
                getattr(request.user, 'nombre', None)
                or getattr(request.user, 'email_inst', None)
                or str(request.user.pk)
            )

            # Pre-chequeo de conflictos externos (NO muta Empresa ni CalificacionTributaria)
            empresas_existentes = {
                e.rut: e
                for e in Empresa.objects.filter(rut__in=[fv['rut'] for fv in filas_validas])
            }
            conflictos_externos = []
            primer_conflicto_calif = None

            for fv in filas_validas:
                emp = empresas_existentes.get(fv['rut'])
                if not emp:
                    continue
                conflicto = (
                    CalificacionTributaria.objects.filter(
                        id_empresa=emp,
                        periodo_anual=fv['fecha_obj'],
                        informacion_verificada=True,
                    )
                    .exclude(id_usuario_corredor=request.user)
                    .first()
                )
                if conflicto:
                    if primer_conflicto_calif is None:
                        primer_conflicto_calif = conflicto
                    periodo_str = fv['fecha_obj'].strftime('%Y-%m-%d')
                    conflictos_externos.append({
                        'fila': fv['fila_nro'],
                        'rut_emisor': fv['rut'],
                        'razon_social': fv['razon_social'],
                        'periodo_anual': periodo_str,
                        'motivo': (
                            f"Fila {fv['fila_nro']}: RUT {fv['rut']} en período {periodo_str} "
                            f"ya está registrada por otro corredor."
                        ),
                    })

            # Si en la carga masiva las filas que apuntan a una calificación
            # propia eliminada o esten inactivas bloquean el archivo completo.
            conflictos_historico = []
            for fv in filas_validas:
                emp = empresas_existentes.get(fv['rut'])
                if not emp:
                    continue
                propias = CalificacionTributaria.objects.filter(
                    id_empresa=emp,
                    periodo_anual=fv['fecha_obj'],
                    id_usuario_corredor=request.user,
                )
                if propias.filter(informacion_verificada=False).exists() and not propias.filter(informacion_verificada=True).exists():
                    periodo_str = fv['fecha_obj'].strftime('%Y-%m-%d')
                    conflictos_historico.append({
                        'fila': fv['fila_nro'],
                        'rut_emisor': fv['rut'],
                        'razon_social': fv['razon_social'],
                        'periodo_anual': periodo_str,
                        'motivo': (
                            f"Fila {fv['fila_nro']}: RUT {fv['rut']} en período {periodo_str} "
                            f"está eliminada (Histórico SII) y no se puede volver a cargar."
                        ),
                    })

            # La carga masiva solo actualiza calificaciones de origen masivo.
            # Si una fila coincide con una calificación propia ingresada manualmente, se bloquea el archivo
            # completo esa calificación se corrige desde Editar.
            conflictos_origen_manual = []
            for fv in filas_validas:
                emp = empresas_existentes.get(fv['rut'])
                if not emp:
                    continue
                es_manual = CalificacionTributaria.objects.filter(
                    id_empresa=emp,
                    periodo_anual=fv['fecha_obj'],
                    id_usuario_corredor=request.user,
                    informacion_verificada=True,
                    id_documento__archivomasivo__isnull=True,
                ).exists()
                if es_manual:
                    periodo_str = fv['fecha_obj'].strftime('%Y-%m-%d')
                    conflictos_origen_manual.append({
                        'fila': fv['fila_nro'],
                        'rut_emisor': fv['rut'],
                        'razon_social': fv['razon_social'],
                        'periodo_anual': periodo_str,
                        'motivo': (
                            f"Fila {fv['fila_nro']}: ya existe una calificación de ingreso manual para RUT {fv['rut']} "
                            f"en el período {periodo_str}. No se puede agregar por carga masiva."
                        ),
                    })

            if conflictos_origen_manual:
                LogAuditoria.objects.create(
                    id_usuario=request.user,
                    id_calificacion=None,
                    accion_realizada="CARGA_ORIGEN_MANUAL_BLOQUEADA",
                    tipo_archivo=extension.upper()[:15],
                    detalle_cambio_calificacion=(
                        f"Carga bloqueada en {nombre_archivo}: {len(conflictos_origen_manual)} fila(s) "
                        f"coinciden con calificaciones registradas manualmente."
                    ),
                )
                return Response(
                    {
                        'error': (
                            f"Carga bloqueada: {len(conflictos_origen_manual)} fila(s) ya existen como calificaciones "
                            f"de ingreso manual y no se pueden agregar ni actualizar por carga masiva. "
                            f"Si necesitas cambiarlas, usa Editar en el mantenedor."
                        ),
                        'bloqueado': True,
                        'conflictos_autoria': conflictos_origen_manual,
                        'total_conflictos_autoria': len(conflictos_origen_manual),
                    },
                    status=status.HTTP_409_CONFLICT,
                )

            if conflictos_historico:
                LogAuditoria.objects.create(
                    id_usuario=request.user,
                    id_calificacion=None,
                    accion_realizada="CARGA_HISTORICO_BLOQUEADA",
                    tipo_archivo=extension.upper()[:15],
                    detalle_cambio_calificacion=(
                        f"Carga bloqueada en {nombre_archivo}: {len(conflictos_historico)} fila(s) "
                        f"corresponden a calificaciones eliminadas (Histórico SII)."
                    ),
                )
                return Response(
                    {
                        'error': (
                            f"Carga bloqueada: {len(conflictos_historico)} fila(s) corresponden a "
                            f"calificaciones eliminadas (Histórico SII)."
                        ),
                        'bloqueado': True,
                        'conflictos_autoria': conflictos_historico,
                        'total_conflictos_autoria': len(conflictos_historico),
                    },
                    status=status.HTTP_409_CONFLICT,
                )

            if conflictos_externos:
                LogAuditoria.objects.create(
                    id_usuario=request.user,
                    id_calificacion=primer_conflicto_calif,
                    accion_realizada="CARGA_MASIVA_BLOQUEADA",
                    tipo_archivo=extension.upper()[:15],
                    detalle_cambio_calificacion=(
                        f"Carga bloqueada en {nombre_archivo}: {len(conflictos_externos)} conflicto(s) "
                        f"con calificaciones activas de otro corredor."
                    ),
                )
                return Response(
                    {
                        'error': (
                            f"Carga bloqueada: el archivo no se aplicó porque "
                            f"{len(conflictos_externos)} fila(s) chocan con calificaciones "
                            f"ya registradas por otro corredor."
                        ),
                        'bloqueado': True,
                        'conflictos_autoria': conflictos_externos,
                        'total_conflictos_autoria': len(conflictos_externos),
                    },
                    status=status.HTTP_409_CONFLICT,
                )

            # Solo las calificaciones propias se actualizan y las nuevas se crean
            # Se crea UN DocumentoFuente + ArchivoMasivo por archivo.
            # y todas las calificaciones creadas o actualizadas desde este archivo apuntan a él.
            documento_archivo = None
            archivo_masivo = None
            registros_creados = 0
            registros_actualizados = 0
            conflicto_rollback = None
            error_unicidad_fila = None

            with transaction.atomic():
                for fv in filas_validas:
                    empresa, _ = Empresa.objects.select_for_update().get_or_create(
                        rut=fv['rut'],
                        defaults={'razon_social': fv['razon_social'], 'mercado': fv['mercado']},
                    )
                    if empresa.razon_social != fv['razon_social'] or empresa.mercado != fv['mercado']:
                        empresa.razon_social = fv['razon_social']
                        empresa.mercado = fv['mercado']
                        empresa.save()

                    activas_bloqueadas = list(
                        CalificacionTributaria.objects.select_for_update().filter(
                            id_empresa=empresa,
                            periodo_anual=fv['fecha_obj'],
                            informacion_verificada=True,
                        )
                    )

                    # Re-verificación bajo si ambos usuarios suben una calificacion al mismo tiempo 
                    conflicto_carrera = next(
                        (c for c in activas_bloqueadas if c.id_usuario_corredor_id != request.user.pk),
                        None,
                    )
                    if conflicto_carrera:
                        conflicto_rollback = (conflicto_carrera, fv)
                        transaction.set_rollback(True)
                        break

                    existente_propia = next(
                        (c for c in activas_bloqueadas if c.id_usuario_corredor_id == request.user.pk),
                        None,
                    )

                    if documento_archivo is None:
                        documento_archivo = DocumentoFuente.objects.create(
                            id_usuario_carga=request.user,
                            id_empresa=None,  # el archivo contiene varias empresas
                            nombre_archivo=nombre_archivo[:150],
                            tipo_fuente=f"{extension.upper()} Masivo"[:20],
                            estructura_validada=True,
                        )
                        archivo_masivo = ArchivoMasivo.objects.create(
                            id_documento=documento_archivo,
                            extension=extension.upper()[:10],
                            cantidad_registros=0,
                            estado_parseo="Completado",
                        )

                    if existente_propia:
                        monto_anterior = existente_propia.monto_declarado
                        factor_anterior = existente_propia.factor_calculado
                        existente_propia.monto_declarado = fv['monto_num']
                        existente_propia.factor_calculado = fv['factor']
                        existente_propia.tipo_calificacion = "Carga Masiva"
                        existente_propia.detalles_calificacion = fv['detalles_calificacion']
                        # Queda vinculada al archivo que la actualizó por última vez (el historial completo está en la bitácora)
                        existente_propia.id_documento = documento_archivo
                        existente_propia.save()

                        LogAuditoria.objects.create(
                            id_usuario=request.user,
                            id_calificacion=existente_propia,
                            accion_realizada="ACTUALIZAR_CARGA_MASIVA",
                            tipo_archivo=extension.upper()[:15],
                            detalle_cambio_calificacion=(
                                f"Calificación #{existente_propia.id_calificacion} actualizada "
                                f"(alcance local) por {nombre_usuario} desde {nombre_archivo}: "
                                f"monto {monto_anterior} -> {fv['monto_num']}, factor {factor_anterior} -> {fv['factor']}"
                            ),
                        )
                        registros_actualizados += 1
                    else:
                        try:
                            calificacion = CalificacionTributaria.objects.create(
                                id_documento=documento_archivo,
                                id_empresa=empresa,
                                id_usuario_corredor=request.user,
                                periodo_anual=fv['fecha_obj'],
                                monto_declarado=fv['monto_num'],
                                factor_calculado=fv['factor'],
                                tipo_calificacion="Carga Masiva",
                                detalles_calificacion=fv['detalles_calificacion'],
                                informacion_verificada=True,
                            )
                        except IntegrityError:
                            error_unicidad_fila = fv
                            transaction.set_rollback(True)
                            break

                        LogAuditoria.objects.create(
                            id_usuario=request.user,
                            id_calificacion=calificacion,
                            accion_realizada="CARGA_MASIVA",
                            tipo_archivo=extension.upper()[:15],
                            detalle_cambio_calificacion=f"Registro masivo importado desde {nombre_archivo}",
                        )
                        registros_creados += 1

                if archivo_masivo is not None and not (conflicto_rollback or error_unicidad_fila):
                    archivo_masivo.cantidad_registros = registros_creados + registros_actualizados
                    archivo_masivo.save(update_fields=['cantidad_registros'])

            if conflicto_rollback:
                conflicto_carrera, fv = conflicto_rollback
                periodo_str = fv['fecha_obj'].strftime('%Y-%m-%d')
                LogAuditoria.objects.create(
                    id_usuario=request.user,
                    id_calificacion=conflicto_carrera,
                    accion_realizada="CARGA_MASIVA_BLOQUEADA",
                    tipo_archivo=extension.upper()[:15],
                    detalle_cambio_calificacion=(
                        f"Carga bloqueada por concurrencia en {nombre_archivo} (fila {fv['fila_nro']})."
                    ),
                )
                return Response(
                    {
                        'error': 'Carga bloqueada por conflicto concurrente con otro corredor.',
                        'bloqueado': True,
                        'conflictos_autoria': [
                            {
                                'fila': fv['fila_nro'],
                                'rut_emisor': fv['rut'],
                                'razon_social': fv['razon_social'],
                                'periodo_anual': periodo_str,
                                'motivo': (
                                    f"Fila {fv['fila_nro']}: RUT {fv['rut']} en período {periodo_str} "
                                    f"ya está registrada por otro corredor."
                                ),
                            }
                        ],
                        'total_conflictos_autoria': 1,
                    }, status=status.HTTP_409_CONFLICT)

            if error_unicidad_fila:
                fv = error_unicidad_fila
                periodo_str = fv['fecha_obj'].strftime('%Y-%m-%d')
                LogAuditoria.objects.create(
                    id_usuario=request.user,
                    id_calificacion=None,
                    accion_realizada="CARGA_MASIVA_BLOQUEADA",
                    tipo_archivo=extension.upper()[:15],
                    detalle_cambio_calificacion=(
                        f"Carga bloqueada por unicidad en {nombre_archivo} "
                        f"(fila {fv['fila_nro']}, RUT {fv['rut']})."
                    ),
                )
                return Response(
                    {
                        'error': 'Carga bloqueada por restricción de unicidad concurrente.',
                        'bloqueado': True,
                        'conflictos_autoria': [
                            {
                                'fila': fv['fila_nro'],
                                'rut_emisor': fv['rut'],
                                'razon_social': fv['razon_social'],
                                'periodo_anual': periodo_str,
                                'motivo': (
                                    f"Fila {fv['fila_nro']}: RUT {fv['rut']} en período {periodo_str} "
                                    f"ya está registrada."
                                ),
                            }
                        ],
                        'total_conflictos_autoria': 1,
                    },status=status.HTTP_409_CONFLICT)

            return Response(
                {
                    'mensaje': (
                        f'Procesado {nombre_archivo}: {registros_creados} creados, '
                        f'{registros_actualizados} actualizados (propios).'
                    ),
                    'creados': registros_creados,
                    'actualizados': registros_actualizados,
                }, status=status.HTTP_201_CREATED)

        except Exception as e:
            print(f"ERROR EN CARGA MASIVA: {e}")
            return Response(
                {'error': 'No se pudo procesar el archivo. Verifica el formato de las columnas y datos.'}, status=status.HTTP_400_BAD_REQUEST)


class UsuarioAdminAPIView(APIView):
    authentication_classes = [SessionJWTAuthentication]
    permission_classes = [IsAuthenticated, EsAdministrador]

    def get(self, request):
        try:
            usuarios = Usuario.objects.select_related('id_rol').all()
            data = []
            for u in usuarios:
                admin_obj = getattr(u, 'administrador', None)
                rol_rbac = u.id_rol.nombre_rol.strip() if u.id_rol and u.id_rol.nombre_rol else ''
                es_admin = (
                    u.is_superuser
                    or admin_obj is not None
                    or 'admin' in rol_rbac.lower()
                )

                if es_admin:
                    rol_nombre = 'Administrador'
                elif rol_rbac:
                    rol_nombre = rol_rbac
                else:
                    rol_nombre = 'Corredor / Analista'

                data.append({
                    'id': u.id_usuario,
                    'nombre': u.nombre or 'Usuario Sistema',
                    'email': u.email_inst,
                    'rol': rol_nombre,
                    'estado': 'Activo' if u.estado_cuenta else 'Inactivo',
                    'requiere_reset': getattr(u, 'requiere_reset_password', False),
                })
            return Response(data, status=status.HTTP_200_OK)
        except Exception as e:
            print(f"Error cargando usuarios: {e}")
            return Response({'error': 'Error al cargar la lista de usuarios.'}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        
    def post(self, request):
        # Extracción y limpieza de variables del request
        nombre = request.data.get('nombre', '').strip()
        email = (request.data.get('email', '').strip() or request.data.get('email_inst') or '').strip().lower()
        nombre_rol_a = request.data.get('rol', 'Corredor / Analista').strip() or 'Corredor / Analista'

        codigo_corredor = ''#Queda vacio ya que el codigo se genera de manera automatica no se permiten request data para poder escribir
        area_analisis =  'Analisis Tributario'

        # Validar campos obligatorios básicos
        if not nombre or not email:
            return Response({'error': 'Faltan datos obligatorios: nombre e email'}, status=status.HTTP_400_BAD_REQUEST)

        # Restricción para impedir crear cuentas de Administrador por este formulario
        if "admin" in nombre_rol_a.lower():
            return Response({'error': 'No se pueden crear cuentas de administrador en este formulario.'}, status=status.HTTP_400_BAD_REQUEST)

        # Validar correo electrónico institucional único
        if Usuario.objects.filter(email_inst__iexact=email).exists():
            return Response({'error': 'El correo institucional ya se encuentra registrado.'}, status=status.HTTP_400_BAD_REQUEST)

        # Persistencia en base de datos con transacción atómica
        try:
            with transaction.atomic():
                
                nuevo_usuario = Usuario.objects.create_corredor(
                    email_inst=email,
                    password=None,
                    nombre=nombre,
                    rol_nombre=nombre_rol_a,
                    codigo_corredor=codigo_corredor,
                    area_analisis=area_analisis,
                    estado_cuenta=True,
                )
                nuevo_usuario.set_unusable_password()
                nuevo_usuario.requiere_reset_password = True
                nuevo_usuario.save()

                token_plano, registro_token = generar_token_recuperacion(
                    nuevo_usuario, minutos_expiracion=minutos_expiracion_token
                )
                corredor_creado = CorredorAnalista.objects.get(id_usuario=nuevo_usuario)

                LogAuditoria.objects.create(
                    id_usuario=request.user,
                    id_calificacion=None,
                    accion_realizada="CREAR_USUARIO",
                    tipo_archivo="SISTEMA",
                    detalle_cambio_calificacion=(
                        f'Usuario {nombre} ({email}) registrado como {nombre_rol_a} '
                        f'con código {corredor_creado.codigo_corredor}. Token de activación emitido (15 min).'
                    ),
                )

                return Response(
                    {'mensaje': f'Usuario {nombre} registrado exitosamente como {nombre_rol_a}.', 
                    'codigo_corredor': corredor_creado.codigo_corredor,
                    'token_recuperacion': token_plano,
                    'minutos_expiracion': minutos_expiracion_token,
                    'expiracion': registro_token.expiracion.isoformat(),
                    'requiere_reset_password': True,},status=status.HTTP_201_CREATED)

        except Exception as e:
            print(f"Error al crear usuario: {e}")
            return Response(
                {'error': 'Hubo un error interno al crear el usuario en la base de datos.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR)
    
    # BOTÓN "Reset Clave"
    def put(self, request, pk=None):
        target_id = pk or request.data.get('id_usuario') or request.data.get('target_id')

        # Validar parámetros obligatorios
        if not target_id:
            return Response({'error': 'Debe especificar el ID del usuario.'}, status=status.HTTP_400_BAD_REQUEST)

        usuario_target = get_object_or_404(Usuario, pk=target_id)

        # Regla de Negocio: Bloquear el restablecimiento de contraseñas de Administradores por esta vía
        el_admin = getattr(usuario_target, 'administrador', None) is not None
        rol_rbac = usuario_target.id_rol.nombre_rol.strip() if usuario_target.id_rol and usuario_target.id_rol.nombre_rol else ''
        
        if usuario_target.is_superuser or el_admin or 'admin' in rol_rbac.lower():
            return Response({'error': 'No se puede restablecer la contraseña de una cuenta de Administrador desde este formulario.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            with transaction.atomic():
                usuario_target.requiere_reset_password = True
                usuario_target.save()

                token_plano, registro_token = generar_token_recuperacion(
                    usuario_target, minutos_expiracion=minutos_expiracion_token
                )

                LogAuditoria.objects.create(
                    id_usuario=request.user,
                    id_calificacion=None,
                    accion_realizada="RESET_PASSWORD",
                    tipo_archivo="SISTEMA",
                    detalle_cambio_calificacion=f'Token de recuperación emitido ({minutos_expiracion_token} min) para '
                        f'{usuario_target.nombre} ({usuario_target.email_inst}).')

                return Response({
                        'mensaje': f'Token de recuperación habilitado para {usuario_target.nombre} (vigencia {minutos_expiracion_token} minutos).',
                        'id_usuario': usuario_target.id_usuario,
                        'token_recuperacion': token_plano,
                        'minutos_expiracion': minutos_expiracion_token,
                        'expiracion': registro_token.expiracion.isoformat(),}, status=status.HTTP_200_OK)
            
        except Exception as e:
            print(f"Error al resetear contraseña: {e}")
            return Response({'error': 'No se pudo restablecer la contraseña.'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    #Activacion o Desactivado de Cuenta si el usuario admin desactiva la cuenta el Corredor / Analista no tendra permiso y se le negara el acceso.
    def patch(self, request, pk=None):
        target_id = pk or request.data.get('id_usuario') or request.data.get('target_id')

        if not target_id:
            return Response({'error': 'Debe especificar el ID del usuario.'}, status=status.HTTP_400_BAD_REQUEST)

        usuario_target = get_object_or_404(Usuario, pk=target_id)

        el_admin = getattr(usuario_target, 'administrador', None) is not None
        rol_rbac = usuario_target.id_rol.nombre_rol.strip() if usuario_target.id_rol and usuario_target.id_rol.nombre_rol else ''

        if usuario_target.is_superuser or el_admin or 'admin' in rol_rbac.lower():
            return Response({'error': 'No se puede cambiar el estado de una cuenta de Administrador desde este formulario.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            with transaction.atomic():
                nuevo_estado = not bool(usuario_target.estado_cuenta)
                usuario_target.estado_cuenta = nuevo_estado
                usuario_target.save()

                estado_texto = 'Activo' if nuevo_estado else 'Inactivo'

                LogAuditoria.objects.create(
                    id_usuario=request.user,
                    id_calificacion=None,
                    accion_realizada="CAMBIAR_ESTADO_USUARIO",
                    tipo_archivo="SISTEMA",
                    detalle_cambio_calificacion=f"Estado de cuenta de {usuario_target.nombre} ({usuario_target.email_inst}) cambiado a {estado_texto}."
                )

                return Response({
                    'mensaje': f'Cuenta de {usuario_target.nombre} marcada como {estado_texto}.',
                    'id': usuario_target.id_usuario,
                    'estado': estado_texto,
                    'estado_cuenta': nuevo_estado
                }, status=status.HTTP_200_OK)
        except Exception as e:
            print(f"Error al cambiar estado de usuario: {e}")
            return Response({'error': 'No se pudo actualizar el estado de la cuenta.'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

class PaginacionBitacora(PageNumberPagination):
    # Lo que hace esta clase axuliar es traer las bitacoras en secciones en vez de solo traer un limite de 15 bitacoras suponiento que tengamos 20 necesitaremos ver mas 
    page_size = 15                          # Registros devueltos por página por defecto
    page_size_query_param = 'page_size'    # Permite al frontend enviar ?page_size=30 si lo desea
    max_page_size = 100                     # Límite máximo de seguridad por petición

class BitacoraAPIView(APIView):
    authentication_classes = [SessionJWTAuthentication]
    permission_classes = [IsAuthenticated, EsAdministrador]

    def get(self, request):
        try:
            #Obtener el QuerySet completo
            logs = LogAuditoria.objects.select_related('id_usuario').order_by('-fecha_evento')

            # Instanciar y aplicar el paginador
            paginator = PaginacionBitacora()
            page_logs = paginator.paginate_queryset(logs, request)

            #Construir la lista serializada solo con los elementos de la página actual
            data = []
            for log in page_logs:
                data.append({
                    'id': log.id_log,
                    'usuario': log.id_usuario.nombre if log.id_usuario else 'Sistema',
                    'email': log.id_usuario.email_inst if log.id_usuario else '',
                    'fecha': (timezone.localtime(log.fecha_evento).strftime("%Y-%m-%d %H:%M") if log.fecha_evento else ''),
                    'accion': log.accion_realizada,
                    'tipo_archivo': log.tipo_archivo,
                    'detalle': log.detalle_cambio_calificacion
                })

            # Retornar la respuesta paginada estructurada
            return paginator.get_paginated_response(data)

        except Exception as e:
            print(f"Error en bitácora: {e}")
            return Response(
                {'error': 'No se pudo obtener el historial de bitacora'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        
class ExportarBitacoraCSVAPIView(APIView):
    authentication_classes = [SessionJWTAuthentication]
    permission_classes = [IsAuthenticated, EsAdministrador]

    def get(self, request):
        try:
            response = HttpResponse(content_type='text/csv; charset=utf-8-sig')
            response['Content-Disposition'] = f'attachment; filename="Bitacora_Auditoria_NUAM_{datetime.now().strftime("%Y%m%d_%H%M%S")}.csv"'
            response.write('\ufeff')

            writer = csv.writer(response)
            writer.writerow(['ID LOG', 'FECHA EVENTO', 'USUARIO', 'ACCION REALIZADA', 'TIPO ARCHIVO', 'DETALLE DE TRAZABILIDAD'])

            logs = LogAuditoria.objects.select_related('id_usuario').order_by('-fecha_evento')

            for log in logs:
                usuario_email = log.id_usuario.email_inst if log.id_usuario else 'Sistema'
                fecha_str = (timezone.localtime(log.fecha_evento).strftime("%Y-%m-%d %H:%M") if log.fecha_evento else '')
                
                writer.writerow([celda_csv_segura(v) for v in (
                    f"#LOG-{log.id_log:04d}",
                    fecha_str,
                    usuario_email,
                    log.accion_realizada,
                    log.tipo_archivo,
                    log.detalle_cambio_calificacion,
                )])

            return response
        except Exception as e:
            print(f"Error exportando CSV: {e}")
            return Response({'error': 'No se pudo generar el reporte CSV de la bitácora.'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

class RespaldoAPIView(APIView):
    authentication_classes = [SessionJWTAuthentication]
    permission_classes = [IsAuthenticated, EsAdministrador]

    def get(self, request):
        # preview_depuracion solo cuenta lo que se borraría no elimina solo lista.
        # Se usa para llamar a Delete antes de eliminar un Respaldo
        if request.query_params.get('preview_depuracion') == '1':
            fecha_corte = timezone.now() - timedelta(days=5 * 365)
            candidatos = RespaldoBD.objects.filter(fecha_respaldo__lt=fecha_corte).count()
            return Response({
                'candidatos': candidatos,
                'fecha_corte': timezone.localtime(fecha_corte).strftime("%Y-%m-%d"),
            }, status=status.HTTP_200_OK)

        try:
            respaldos = RespaldoBD.objects.order_by('-fecha_respaldo')[:10]
            data = []
            for r in respaldos:
                fecha_local = timezone.localtime(r.fecha_respaldo) if r.fecha_respaldo else None
                fecha_str = fecha_local.strftime("%Y-%m-%d %H:%M") if fecha_local else "N/A"
                data.append({
                    'id': f"#BKP-{r.id_respaldo:03d}",
                    'id_num': r.id_respaldo,
                    'fecha': fecha_str,
                    'ruta': r.ruta_copia_seguridad,
                    'estado': r.estado_backup,
                    'archivos_antiguos_eliminados': r.archivos_antiguos_eliminados,
                })
            return Response(data, status=status.HTTP_200_OK)
        except Exception as e:
            print(f"Error en respaldo GET: {e}")
            return Response({'error': 'Error en la carga de respaldos.'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    def post(self, request):
        try:
            ahora_local = timezone.localtime(timezone.now())
            timestamp = ahora_local.strftime("%Y%m%d_%H%M%S")
            ruta_neon = f"neon://produccion/respaldo_{timestamp}"

            respaldo = RespaldoBD.objects.create(
                id_usuario_admin=request.user,
                ruta_copia_seguridad=ruta_neon,
                estado_backup="Completado",
            )

            LogAuditoria.objects.create(
                id_usuario=request.user,
                accion_realizada="RESPALDO_BD",
                tipo_archivo="NEON",
                detalle_cambio_calificacion=f"Respaldo registrado en Neon: {ruta_neon} (exportación/volcado externo a S3 como mejora futura).",
            )

            return Response(
                {
                    "mensaje": "Respaldo de base de datos registrado en Neon exitosamente.",
                    "id": f"#BKP-{respaldo.id_respaldo:03d}",
                    "ruta": ruta_neon,
                },
                status=status.HTTP_201_CREATED,
            )
        except Exception as e:
            print(f"Error en respaldo POST: {e}")
            return Response(
                {"error": "Error interno al registrar la copia de seguridad."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

    def delete(self, request):
        try:
            with transaction.atomic():
                fecha_corte = timezone.now() - timedelta(days=5 * 365)
                respaldos_antiguos = RespaldoBD.objects.filter(fecha_respaldo__lt=fecha_corte)
                cantidad_eliminados = respaldos_antiguos.count()
                respaldos_antiguos.delete()

                LogAuditoria.objects.create(
                    id_usuario=request.user,
                    id_calificacion=None,
                    accion_realizada="DEPURACION_BACKUPS",
                    tipo_archivo="SISTEMA",
                    detalle_cambio_calificacion=f"Depuración ejecutada: {cantidad_eliminados} respaldos antiguos eliminados.",
                )

                return Response({
                    'mensaje': f'Depuración completada. Se eliminaron {cantidad_eliminados} respaldos antiguos.',
                    'archivos_antiguos_eliminados': cantidad_eliminados,
                }, status=status.HTTP_200_OK)
        except Exception as e:
            print(f"Error en depuración: {e}")
            return Response({'error': 'No se pudo realizar la depuración de respaldos.'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        
class EstadisticasDashboardAPIView(APIView):
    authentication_classes = [SessionJWTAuthentication]
    permission_classes = [IsAuthenticated,EsCorredorAnalista]

    def get(self, request):
        try:
            # Contador de registros asociados al usuario actual (Corredor)
            calificaciones_user = CalificacionTributaria.objects.filter(id_usuario_corredor=request.user)

            #Calificaciones registradas que no esten eliminadas o se les haya aplicado un softdelete
            total_calificaciones = calificaciones_user.filter(informacion_verificada = True).count()

            # Calificaciones registradas que se eliminaron 
            total_eliminadas = calificaciones_user.filter(informacion_verificada = False).count()


            # Se cuentan calificaciones activas según el tipo de su documento
            
            activas = calificaciones_user.filter(informacion_verificada=True)
            total_manuales = activas.filter(id_documento__certificadopdf__isnull=False).count()
            total_masivas = activas.filter(id_documento__archivomasivo__isnull=False).count()

            # Líneas de carga masiva dadas de baja (soft delete): permite ver cuántas filas
            # de los archivos se han descontado respecto del total cargado.
            masivas_eliminadas = calificaciones_user.filter(
                informacion_verificada=False, id_documento__archivomasivo__isnull=False
            ).count()

            
            return Response({
                'calificaciones': total_calificaciones,
                'eliminadas': total_eliminadas,
                'manuales': total_manuales,
                'masivas': total_masivas,
                'masivas_eliminadas': masivas_eliminadas,
                'masivas_total_lineas': total_masivas + masivas_eliminadas,
            }, status=status.HTTP_200_OK)
        except Exception as e:
            print(f"Error cargando estadísticas: {e}")
            return Response({'error': 'No se pudieron calcular los datos estadisticos de las calificaciones en el dashboard'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

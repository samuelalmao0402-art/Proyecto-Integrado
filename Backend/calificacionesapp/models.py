from django.db import models
from django.utils import timezone
from django.db.models import Q
from django.contrib.auth.models import AbstractBaseUser, PermissionsMixin, BaseUserManager
# Create your models here.


class RolRBAC(models.Model):
    id_rol = models.AutoField(primary_key=True)
    nombre_rol = models.CharField(max_length=30)
    privilegios = models.CharField(max_length=100)#cambios en el largo 255 caracteres era demasiado
    descripcion = models.CharField(max_length=100)#cambios en el largo se pasan de 150 a 100 


class UsuarioManager(BaseUserManager):
    def create_user(self, email_inst, password=None, **extra_fields):
        if not email_inst:
            raise ValueError('El correo institucional es obligatorio.')
        email_inst = self.normalize_email(email_inst)
        user = self.model(email_inst=email_inst, **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, email_inst, password=None, **extra_fields):
        extra_fields.setdefault('is_staff', True)
        extra_fields.setdefault('is_superuser', True)
        extra_fields.setdefault('estado_cuenta', True)

        if extra_fields.get('is_staff') is not True:
            raise ValueError('El superusuario debe tener is_staff=True.')
        if extra_fields.get('is_superuser') is not True:
            raise ValueError('El superusuario debe tener is_superuser=True.')

        if 'id_rol' not in extra_fields or extra_fields['id_rol'] is None:
            rol_admin, _ = RolRBAC.objects.get_or_create(
                nombre_rol='Administrador',
                defaults={
                    'privilegios': 'Acceso Total / Administración General',
                    'descripcion': 'Perfil de administrador del sistema',
                },
            )
            extra_fields['id_rol'] = rol_admin

        user = self.create_user(email_inst, password, **extra_fields)

        Administrador.objects.get_or_create(
            id_usuario=user,
            defaults={
                'nivel_acceso': 'Administrador',
                'fecha_asignacion': timezone.now().date(),
            },
        )

        return user

    def create_corredor(self, email_inst, password=None, **extra_fields):
        extra_fields.setdefault('is_staff', False)
        extra_fields.setdefault('is_superuser', False)
        extra_fields.setdefault('estado_cuenta', True)

        rol_nombre = (extra_fields.pop('rol_nombre', None) or 'Corredor / Analista').strip()
        if 'id_rol' not in extra_fields or extra_fields['id_rol'] is None:
            rol_obj, _ = RolRBAC.objects.get_or_create(
                nombre_rol=rol_nombre,
                defaults={
                    'privilegios': 'Lectura/Escritura',
                    'descripcion': 'Perfil estándar de corredor de bolsa / analista',
                },
            )
            extra_fields['id_rol'] = rol_obj

        codigo_corredor = (extra_fields.pop('codigo_corredor', None) or '').strip()
        area_analisis = (extra_fields.pop('area_analisis', None) or 'Analisis Tributario').strip()

        user = self.create_user(email_inst, password, **extra_fields)

        base_codigo = codigo_corredor or f"CORR-{user.id_usuario:03d}"
        codigo_final = base_codigo
        intento = 1
        while CorredorAnalista.objects.filter(codigo_corredor=codigo_final).exists():
            codigo_final = f"{base_codigo}-{intento}"
            intento += 1

        CorredorAnalista.objects.get_or_create(
            id_usuario=user,
            defaults={
                'codigo_corredor': codigo_final,
                'area_analisis': area_analisis,
            },
        )

        return user


class Usuario(AbstractBaseUser, PermissionsMixin):
    id_usuario = models.AutoField(primary_key=True)
    id_rol = models.ForeignKey('RolRBAC', on_delete=models.PROTECT, null=True, blank=True)
    nombre = models.CharField(max_length=100)
    email_inst = models.EmailField(max_length=100,unique=True)
    estado_cuenta = models.BooleanField(default=True)

    requiere_reset_password = models.BooleanField(default=False)

    # Campos obligatorios para el sistema de permisos de Django
    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(default=False)

    objects = UsuarioManager()

    USERNAME_FIELD = 'email_inst'
    REQUIRED_FIELDS = ['nombre']


class TokenRecuperacion(models.Model):
    id_token = models.AutoField(primary_key=True)
    id_usuario = models.ForeignKey(Usuario, on_delete=models.CASCADE, db_column='id_usuario', related_name='tokens_recuperacion',)
    token_hash = models.CharField(max_length=128, unique=True)
    creacion = models.DateTimeField(auto_now_add=True)
    expiracion = models.DateTimeField()
    usado = models.BooleanField(default=False)


class Administrador(models.Model):
    id_usuario = models.OneToOneField(Usuario, primary_key=True, on_delete=models.CASCADE, db_column='id_usuario')
    nivel_acceso = models.CharField(max_length=50, default="Administrador")
    fecha_asignacion = models.DateField()


class CorredorAnalista(models.Model):
    id_usuario = models.OneToOneField(Usuario, primary_key=True, on_delete=models.CASCADE, db_column='id_usuario')
    codigo_corredor = models.CharField(max_length=30)
    area_analisis = models.CharField(max_length=80)


class RespaldoBD(models.Model):
    id_respaldo = models.AutoField(primary_key=True)
    id_usuario_admin = models.ForeignKey(Usuario, on_delete=models.SET_NULL, null=True, blank=True, db_column='id_usuario_admin')
    fecha_respaldo = models.DateTimeField(auto_now_add=True)
    ruta_copia_seguridad = models.CharField(max_length=255)
    archivos_antiguos_eliminados = models.PositiveIntegerField(default=0)
    estado_backup = models.CharField(max_length=30)


class Empresa(models.Model):
    id_empresa = models.AutoField(primary_key=True)
    rut = models.CharField(max_length=15, unique=True)
    razon_social = models.CharField(max_length=150)
    mercados = [
        ('Chile (BCS)', 'Chile (BCS)'),
        ('Perú (BVL)', 'Perú (BVL)'),
        ('Colombia (BVC)', 'Colombia (BVC)'),
    ]
    mercado = models.CharField(max_length=50, choices=mercados)


class DocumentoFuente(models.Model):
    id_documento = models.AutoField(primary_key=True)
    id_usuario_carga = models.ForeignKey(Usuario, on_delete=models.PROTECT, db_column='id_usuario_carga', related_name='documentos_cargados')
    id_empresa = models.ForeignKey(Empresa, on_delete=models.PROTECT, db_column='id_empresa', null=True, blank=True)
    nombre_archivo = models.CharField(max_length=150)
    tipo_fuente = models.CharField(max_length=20)
    estructura_validada = models.BooleanField(default=True)
    fecha_carga = models.DateTimeField(auto_now_add=True)


class CalificacionTributaria(models.Model):
    id_calificacion = models.AutoField(primary_key=True)
    id_documento = models.ForeignKey(DocumentoFuente, on_delete=models.PROTECT, db_column='id_documento')
    id_empresa = models.ForeignKey(Empresa, on_delete=models.PROTECT, db_column='id_empresa')
    id_usuario_corredor = models.ForeignKey(Usuario, on_delete=models.PROTECT, db_column='id_usuario_corredor', related_name='calificacion_registrada')
    periodo_anual = models.DateField()
    monto_declarado = models.DecimalField(max_digits=40, decimal_places=2)
    factor_calculado = models.DecimalField(max_digits=40, decimal_places=8)
    tipo_calificacion = models.CharField(max_length=150)
    detalles_calificacion = models.TextField(null=True, blank=True)
    informacion_verificada = models.BooleanField(default=True)
    fecha_registro = models.DateTimeField(auto_now_add=True)

    class Meta:# Clase axuliar para las calificaciones ya existentes por usuario 
        constraints = [
            models.UniqueConstraint(
                fields=['id_usuario_corredor', 'id_empresa', 'periodo_anual'],
                condition=Q(informacion_verificada=True),
                name='uq_calificacion_activa_corredor_empresa_periodo',
            )
        ]


class LogAuditoria(models.Model):
    id_log = models.AutoField(primary_key=True)
    id_usuario = models.ForeignKey(Usuario, on_delete=models.PROTECT, db_column='id_usuario')
    id_calificacion = models.ForeignKey(CalificacionTributaria, on_delete=models.PROTECT, db_column='id_calificacion', null=True, blank=True)
    fecha_evento = models.DateTimeField(auto_now_add=True)
    accion_realizada = models.CharField(max_length=50)
    tipo_archivo = models.CharField(max_length=15)
    detalle_cambio_calificacion = models.TextField()

    # Bitácora append-only: un registro solo se crea, nunca se edita ni se borra trazabilidad.
    def save(self, *args, **kwargs):
        if self.pk is not None and not self._state.adding:
            raise PermissionError('La bitácora de auditoría es inmutable: no se permite modificar registros.')
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise PermissionError('La bitácora de auditoría es inmutable: no se permite eliminar registros.')


class CertificadoPDF(models.Model):
    id_documento = models.OneToOneField(DocumentoFuente, primary_key=True, on_delete=models.CASCADE, db_column='id_documento')
    folio_certificado = models.CharField(max_length=50)
    paginas = models.PositiveIntegerField(default=1)
    ingreso_manual = models.BooleanField(default=True)


class ArchivoMasivo(models.Model):
    id_documento = models.OneToOneField(DocumentoFuente, primary_key=True, on_delete=models.CASCADE, db_column='id_documento')
    extension = models.CharField(max_length=10)
    cantidad_registros = models.PositiveIntegerField(default=0)
    estado_parseo = models.CharField(max_length=30)

from .models import TokenRecuperacion
from datetime import timedelta
from django.utils import timezone
import hashlib
import secrets

minutos_expiracion_token = 15


def generar_token_recuperacion(usuario, minutos_expiracion=minutos_expiracion_token):
    TokenRecuperacion.objects.filter(
        id_usuario=usuario,
        usado=False,
    ).update(usado=True)

    token_plano = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(token_plano.encode('utf-8')).hexdigest()
    expiracion = timezone.now() + timedelta(minutes=minutos_expiracion)

    registro_token = TokenRecuperacion.objects.create(
        id_usuario=usuario,
        token_hash=token_hash,
        expiracion=expiracion,
        usado=False,
    )
    return token_plano, registro_token
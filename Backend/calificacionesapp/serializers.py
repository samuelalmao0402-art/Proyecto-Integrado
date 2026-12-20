from django.contrib.auth import authenticate, get_user_model
from rest_framework import serializers

Usuario = get_user_model()


class LoginSerializer(serializers.Serializer):
    email_inst = serializers.CharField(required=False, allow_blank=True)
    email = serializers.EmailField(required=False, allow_blank=True)
    password = serializers.CharField(
        write_only=True, trim_whitespace=False, required=False, allow_blank=True
    )

    def validate(self, attrs):
        raw_email = attrs.get("email_inst") or attrs.get("email") or ""
        email = raw_email.strip().lower()
        password = attrs.get("password") or ""

        # 1. Validar presencia de credenciales obligatorias
        if not email or not password:
            raise serializers.ValidationError(
                {"error": "Los campos: correo institucional y la contraseña son obligatorios."}
            )

        # 2. Longitud mínima general (12). Se valida ANTES de buscar el usuario y con un mensaje
        #    que no menciona el rol, para no revelar si el correo existe o es de un administrador.
        if len(password) < 12:
            raise serializers.ValidationError(
                {"error": "La contraseña no cumple la longitud mínima exigida."}
            )

        # 3. Autenticación oficial contra Django
        request = self.context.get("request")
        user = authenticate(request=request, username=email, password=password)

        if user is None:
            # Correo inexistente, clave incorrecta o cuenta inactiva: siempre el mismo mensaje (OWASP A07)
            raise serializers.ValidationError({"error": "Credenciales inválidas."})

        if not user.is_active or not getattr(user, "estado_cuenta", True):
            raise serializers.ValidationError({"error": "Credenciales inválidas."})

        # 4. Política por rol: el Administrador exige 15 caracteres. Solo se evalúa con la clave ya
        #    verificada, así un tercero no puede usarla para descubrir qué cuentas son de administrador.
        role_name = (
            getattr(user.id_rol, "nombre_rol", "").strip().lower()
            if getattr(user, "id_rol", None)
            else ""
        )
        es_admin = (
            "admin" in role_name
            or getattr(user, "is_superuser", False)
            or hasattr(user, "administrador")
        )
        if es_admin and len(password) < 15:
            raise serializers.ValidationError(
                {"error": "La contraseña no cumple la longitud mínima exigida."}
            )

        attrs["user"] = user
        return attrs

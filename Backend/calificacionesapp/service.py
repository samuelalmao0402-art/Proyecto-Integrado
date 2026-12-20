import os
import subprocess
from django.conf import settings
from django.db import connection
from django.utils import timezone

# Referencia de respaldo local mediante pg_dump (no se ejecuta en producción).
# Actualmente el gestor de base de datos en producción (Neon) administra las copias
# de seguridad, mientras el sistema registra el historial y el usuario responsable
# en la base de datos. Se conserva este archivo como referencia ante futuras
# mejoras de respaldo externo en la nube (por ejemplo, AWS S3).

def generar_backup_postgresql_local():
    """
    Ejecuta pg_dump en el sistema operativo local utilizando
    la configuración activa de PostgreSQL en el ORM.
    """
    timestamp = timezone.now().strftime("%Y%m%d_%H%M%S")
    nombre_archivo = f"pg_backup_{timestamp}.dump"

    directorio_backups = getattr(
        settings,
        "BACKUP_DIR",
        os.path.join(settings.BASE_DIR, "backups_db"),
    )
    os.makedirs(directorio_backups, exist_ok=True)
    ruta_archivo_local = os.path.join(directorio_backups, nombre_archivo)

    db_params = connection.settings_dict
    env = os.environ.copy()
    env["PGPASSWORD"] = str(db_params.get("PASSWORD", ""))

    comando = [
        "pg_dump",
        "-h", str(db_params.get("HOST", "localhost") or "localhost"),
        "-p", str(db_params.get("PORT", "5432") or "5432"),
        "-U", str(db_params.get("USER", "postgres")),
        "-F", "c",
        "-b",
        "-v",
        "-f", ruta_archivo_local,
        str(db_params.get("NAME", "nuam_db")),
    ]

    try:
        subprocess.run(comando, env=env, check=True, capture_output=True, text=True)
    except FileNotFoundError:
        raise RuntimeError(
            "El ejecutable 'pg_dump' no se encuentra instalado o no está en el PATH del sistema."
        )
    except subprocess.CalledProcessError as e:
        raise RuntimeError(f"Error en pg_dump: {e.stderr}")

    ruta_trazabilidad = f"local://backups_db/{nombre_archivo}"
    return nombre_archivo, ruta_trazabilidad, ruta_archivo_local
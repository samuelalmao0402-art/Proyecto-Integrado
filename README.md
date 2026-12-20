# Nuam-Mantenedor

En Local: Backend Django REST + Frontend React (Vite).
Base de datos: PostgreSQL local (administrado con pgAdmin 4).

## 1. Backend
```bash
cd Backend
python -m venv venv
venv\Scripts\activate            # Linux/Mac: source venv/bin/activate
pip install -r requirements.txt
copy .env.example .env           # Linux/Mac: cp .env.example .env  (completar las claves)
python manage.py migrate
python manage.py createsuperuser
python manage.py runserver
```
Pruebas: `pytest -v`

## 2. Frontend
```bash
cd Frontend/Calificaciones
npm install
npm run dev                      # http://localhost:5173
```

---------------------------------------------------------------------------------------------------------

En Produccion: Backend Django REST(Render) + Frontend React(Vite) (Vercel).
Base de datos: PostgreSQL(Neon).

## 3. Producción
1. Se sube el proyecto a GitHub (sin el `.env`).
2. Se crea la base de datos en Neon y se obtiene `DATABASE_URL`.
3. En Render (backend) se conecta el repositorio y se configuran las variables: `SECRET_KEY`, `DEBUG=False`, `DATABASE_URL`, `FRONTEND_ORIGINS`.
   - Build: `pip install -r requirements.txt && python manage.py collectstatic --noinput && python manage.py migrate`
   - Start: `gunicorn calificacion.wsgi:application`
4. En Vercel (frontend) se conecta el repositorio con raíz `Frontend/Calificaciones`. En `vercel.json` se reemplaza `NUAM-BACKEND.onrender.com` por la URL real que entrega Render.
5. Se comprueba: abrir la URL de Vercel, iniciar sesión con cada rol y revisar la bitácora.
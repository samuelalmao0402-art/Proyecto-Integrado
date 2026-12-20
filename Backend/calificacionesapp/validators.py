
MERCADOS_VALIDOS = ('Chile (BCS)', 'Perú (BVL)', 'Colombia (BVC)')

def es_mercado_chile(mercado) -> bool:
    return str(mercado or '').strip().lower().startswith('chile')

def rut_chileno_valido(rut: str) -> bool:
    #Valida el dígito verificador de un RUT chileno con el algoritmo módulo 11.
    #Solo aplica a emisores del mercado chileno: el RUC de Perú y el NIT de Colombia, tienen reglas propias, por eso para esos mercados se mantiene solo el control de formato.
    #Acepta '76123456-5', '761234565' o con DV 'K'/'k'. Los puntos se rechazan antes.
    
    limpio = str(rut or '').strip().replace('-', '').upper()
    if len(limpio) < 2:
        return False
    cuerpo, dv = limpio[:-1], limpio[-1]
    if not cuerpo.isdigit():
        return False

    suma, multiplicador = 0, 2
    for digito in reversed(cuerpo):
        suma += int(digito) * multiplicador
        multiplicador = 2 if multiplicador == 7 else multiplicador + 1

    resto = 11 - (suma % 11)
    dv_esperado = '0' if resto == 11 else 'K' if resto == 10 else str(resto)
    return dv == dv_esperado


def es_mercado_peru(mercado) -> bool:
    return str(mercado or '').strip().lower().startswith(('perú', 'peru'))

def es_mercado_colombia(mercado) -> bool:
    return str(mercado or '').strip().lower().startswith('colombia')

def ruc_peruano_valido(ruc: str) -> bool:
    #RUC de Perú (SUNAT): 11 dígitos seguidos, SIN guion, el último es el verificador.
    ruc = str(ruc or '').strip()
    if not (ruc.isdigit() and len(ruc) == 11 and ruc[:2] in ('10', '15', '16', '17', '20')):
        return False
    pesos = (5, 4, 3, 2, 7, 6, 5, 4, 3, 2)
    suma = sum(int(d) * p for d, p in zip(ruc[:10], pesos))
    dv = 11 - (suma % 11)
    dv = 0 if dv == 10 else 1 if dv == 11 else dv
    return int(ruc[10]) == dv

def nit_colombiano_valido(nit: str) -> bool:
    #NIT de Colombia (DIAN): número base + guion + dígito verificador, por ejemplo 900123456-8.
    nit = str(nit or '').strip()
    if nit.count('-') != 1:
        return False
    base, dv = nit.split('-')
    if not (base.isdigit() and dv.isdigit() and len(dv) == 1 and 5 <= len(base) <= 15):
        return False
    pesos = (3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71)
    suma = sum(int(d) * p for d, p in zip(reversed(base), pesos))
    resto = suma % 11
    esperado = resto if resto in (0, 1) else 11 - resto
    return int(dv) == esperado

def error_identificador_emisor(rut: str, mercado) -> str | None:
    #Valida el identificador tributario según el país del mercado.
    #Devuelve el mensaje de error o None si es válido.
    #Los puntos de miles no se aceptan: se guardan sin puntos para que la búsqueda sea consistente.
    
    valor = str(rut or '').strip()
    if '.' in valor:
        return 'Ingresa el identificador sin puntos (ej: 12345678-K).'
    if es_mercado_chile(mercado):
        if '-' not in valor or not rut_chileno_valido(valor):
            return 'El RUT chileno no es válido: usa el formato 12345678-K y revisa el dígito verificador.'
    elif es_mercado_colombia(mercado):
        if not nit_colombiano_valido(valor):
            return 'El NIT colombiano no es válido: usa el formato 900123456-8 y revisa el dígito verificador.'
    elif es_mercado_peru(mercado):
        if not ruc_peruano_valido(valor):
            return 'El RUC peruano no es válido: deben ser 11 dígitos sin guion y con verificador correcto.'
    return None


def celda_csv_segura(valor) -> str:
    #Evita la inyección de fórmulas al abrir el CSV en Excel (OWASP CSV Injection).

    #Si el texto empieza con = + - @ (o tab/retorno de carro), se antepone un apóstrofo para que Excel lo trate como texto y no lo ejecute como fórmula.
    
    texto = '' if valor is None else str(valor)
    if texto and texto[0] in ('=', '+', '-', '@', '\t', '\r'):
        return "'" + texto
    return texto

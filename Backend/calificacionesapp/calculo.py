from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

FACTOR_MIN = Decimal("0")
FACTOR_MAX = Decimal("1")
FACTOR_QUANT = Decimal("0.00000001")
MONTO_QUANT = Decimal("0.01")


class CalculadoraTributaria:
    """Valida montos y calcula/valida factores tributarios (<= 1, hasta 8 decimales)."""

    @staticmethod
    def _a_decimal(valor, nombre_campo: str) -> Decimal:
        if valor is None or str(valor).strip() == "":
            raise ValueError(f"El campo '{nombre_campo}' es obligatorio.")
        try:
            dec = Decimal(str(valor).strip())
        except (InvalidOperation, ValueError):
            raise ValueError(f"El campo '{nombre_campo}' no es un número válido.")
        if dec.is_nan() or dec.is_infinite():
            raise ValueError(f"El campo '{nombre_campo}' debe ser un número finito.")
        return dec

    @classmethod
    def validar_monto(cls, monto_raw, permitir_cero: bool = False) -> Decimal:
        monto = cls._a_decimal(monto_raw, "monto_declarado")
        if permitir_cero:
            if monto < Decimal("0"):
                raise ValueError("El monto no puede ser negativo.")
        else:
            if monto <= Decimal("0"):
                raise ValueError("El monto declarado debe ser mayor a cero.")
        return monto.quantize(MONTO_QUANT, rounding=ROUND_HALF_UP)

    @classmethod
    def validar_factor(cls, factor_raw) -> Decimal:
        factor = cls._a_decimal(factor_raw, "factor_calculado").quantize(
            FACTOR_QUANT, rounding=ROUND_HALF_UP
        )
        if factor < FACTOR_MIN or factor > FACTOR_MAX:
            raise ValueError(f"El factor calculado ({factor}) debe estar entre 0 y 1.")
        return factor

    @classmethod
    def calcular_factor_proporcional(cls, monto_columna_raw, suma_montos_raw) -> Decimal:
        """Calcula factor = monto_columna / suma_montos a 8 decimales en rango [0, 1]."""
        monto_col = cls._a_decimal(monto_columna_raw, "monto_columna")
        suma_total = cls._a_decimal(suma_montos_raw, "suma_montos")

        if monto_col < Decimal("0"):
            raise ValueError("El monto de la columna no puede ser negativo.")
        if suma_total <= Decimal("0"):
            raise ValueError("La suma de montos debe ser mayor a 0.")

        factor = (monto_col / suma_total).quantize(FACTOR_QUANT, rounding=ROUND_HALF_UP)
        return cls.validar_factor(factor)

    @classmethod
    def resolver_factor(
        cls,
        monto_declarado_raw,
        factor_raw=None,
        suma_montos_raw=None,
        multiplicador_defecto: str = "0.00000000004",
    ) -> Decimal:
        monto_dec = cls._a_decimal(monto_declarado_raw, "monto_declarado")

        if suma_montos_raw is not None and str(suma_montos_raw).strip() != "":
            return cls.calcular_factor_proporcional(monto_dec, suma_montos_raw)

        if factor_raw is not None and str(factor_raw).strip() != "":
            return cls.validar_factor(factor_raw)

        factor_auto = (monto_dec * Decimal(multiplicador_defecto)).quantize(
            FACTOR_QUANT, rounding=ROUND_HALF_UP
        )
        return cls.validar_factor(factor_auto)
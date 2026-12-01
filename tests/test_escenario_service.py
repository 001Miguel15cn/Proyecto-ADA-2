"""Prueba de humo: importar el escenario conceptual y optimizarlo por el servicio.

Ejecutar desde la raíz del repositorio: python -m unittest discover tests
"""

import json
import tempfile
import unittest
from pathlib import Path

from API.repositories import EscenarioRepository
from API.services import EscenarioServiceImpl

CONCEPTUAL = Path(__file__).resolve().parents[1] / "Modelo" / "escenario_conceptual.json"


class EscenarioServiceTest(unittest.TestCase):
    def setUp(self):
        self.directorio = tempfile.TemporaryDirectory()
        self.addCleanup(self.directorio.cleanup)
        self.servicio = EscenarioServiceImpl(EscenarioRepository(self.directorio.name))
        self.servicio.crear("demo", "Demo")

    def test_escenario_vacio_no_es_valido(self):
        self.assertFalse(self.servicio.validar("demo")["valido"])

    def test_importar_y_optimizar_devuelve_resultado_serializable(self):
        self.servicio.importar_archivo("demo", CONCEPTUAL.name, CONCEPTUAL.read_bytes())
        self.assertTrue(self.servicio.validar("demo")["valido"])

        resultado = self.servicio.optimizar("demo")

        self.assertEqual(resultado["estado"], "Optimal")
        json.dumps(resultado)  # la respuesta HTTP no admite claves compuestas
        self.assertGreater(resultado["cobertura_global_pct"], 0)
        # La ruta C1->Z3 está bloqueada en el escenario conceptual.
        usadas = {(r["origen"], r["destino"]) for r in resultado["rutas_usadas"]}
        self.assertNotIn(("C1", "Z3"), usadas)

    def test_importar_json_envuelto_en_documento_de_escenario(self):
        datos = json.loads(CONCEPTUAL.read_text(encoding="utf-8"))
        documento = {"id": "otro", "nombre": "Escenario externo", "datos": datos}
        self.servicio.importar_archivo("demo", "escenario.json", json.dumps(documento).encode())

        importado = self.servicio.obtener("demo")
        self.assertEqual(importado["id"], "demo")
        self.assertEqual(importado["datos"], datos)
        self.assertTrue(self.servicio.validar("demo")["valido"])

    def test_serializar_rutas_vacias_como_lista(self):
        resultado = self.servicio._serializar_resultado({"rutas_usadas": {}})
        self.assertEqual(resultado["rutas_usadas"], [])


if __name__ == "__main__":
    unittest.main()

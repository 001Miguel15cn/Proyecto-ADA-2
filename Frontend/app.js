// Interfaz del sistema: habla con la API REST por HTTP/JSON y no conoce el solver.
"use strict";

const $ = (selector) => document.querySelector(selector);
const formato = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 2 });
const num = (valor) => (valor == null ? "—" : formato.format(valor));

const PESTANAS = [
  ["ayudas", "Ayudas y prioridades"],
  ["centros", "Centros"],
  ["zonas", "Zonas"],
  ["rutas", "Rutas"],
  ["resultados", "Resultados"],
];

let escenarios = [];
let actual = null;          // { id, nombre, datos, prioridades: [{ id, peso }] }
let sucio = false;
let resultado = null;
let resultadoDesactualizado = false;
let pestana = "ayudas";

// ---------------------------------------------------------------- utilidades

function h(etiqueta, props = {}, ...hijos) {
  const el = document.createElement(etiqueta);
  for (const [clave, valor] of Object.entries(props)) {
    if (valor == null) continue;
    if (clave.startsWith("on")) el.addEventListener(clave.slice(2), valor);
    else if (clave in el) el[clave] = valor;
    else el.setAttribute(clave, valor);
  }
  el.append(...hijos.flat().filter((hijo) => hijo != null));
  return el;
}

async function api(ruta, opciones = {}) {
  if (opciones.json !== undefined) {
    opciones = {
      ...opciones,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opciones.json),
    };
  }
  let respuesta;
  try {
    respuesta = await fetch(`/api${ruta}`, opciones);
  } catch {
    throw new Error("No hay conexión con el servidor. Verifica que la API esté en ejecución.");
  }
  if (respuesta.status === 204) return null;
  const cuerpo = await respuesta.json().catch(() => null);
  if (!respuesta.ok) throw new Error(textoError(cuerpo?.detail) || `Error ${respuesta.status}`);
  return cuerpo;
}

// FastAPI responde `detail` como texto (reglas) o como lista (forma de los datos).
function textoError(detalle) {
  if (Array.isArray(detalle)) {
    return detalle.map((e) => `${e.loc.slice(1).join(" › ")}: ${e.msg}`).join("\n");
  }
  return detalle;
}

function avisar(tipo, titulo, lineas = []) {
  const aviso = $("#aviso");
  aviso.hidden = false;
  aviso.className = tipo;
  aviso.replaceChildren(h("strong", {}, titulo));
  if (lineas.length) aviso.append(h("ul", {}, lineas.map((linea) => h("li", {}, linea))));
}

async function accion(tarea) {
  const botones = document.querySelectorAll("button");
  botones.forEach((b) => (b.disabled = true));
  try {
    await tarea();
  } catch (error) {
    avisar("error", "No se pudo completar la acción", String(error.message).split("\n"));
  } finally {
    botones.forEach((b) => (b.disabled = false));
  }
}

function marcarSucio() {
  sucio = true;
  if (resultado) resultadoDesactualizado = true;
  $("#estado").textContent = "Cambios sin guardar";
}

// ------------------------------------------------- consistencia entre tablas

const renombrarClave = (objeto, antes, ahora) => {
  if (objeto && antes in objeto) {
    objeto[ahora] = objeto[antes];
    delete objeto[antes];
  }
};

// Al cambiar un identificador se actualizan las referencias para no perder datos.
const alRenombrar = {
  tipo(antes, ahora) {
    const d = actual.datos;
    d.centros.forEach((c) => {
      renombrarClave(c.inventario, antes, ahora);
      renombrarClave(c.reserva, antes, ahora);
    });
    d.zonas.forEach((z) => renombrarClave(z.demanda, antes, ahora));
    d.incompatibilidades.forEach((i) => i.ayuda === antes && (i.ayuda = ahora));
  },
  centro(antes, ahora) {
    const d = actual.datos;
    d.rutas.forEach((r) => r.origen === antes && (r.origen = ahora));
    d.incompatibilidades.forEach((i) => i.centro === antes && (i.centro = ahora));
  },
  zona(antes, ahora) {
    actual.datos.rutas.forEach((r) => r.destino === antes && (r.destino = ahora));
  },
  prioridad(antes, ahora) {
    actual.datos.zonas.forEach((z) => z.prioridad === antes && (z.prioridad = ahora));
  },
};

// Al quitar un registro se quita también lo que dependía de él.
function podar() {
  const d = actual.datos;
  const ids = (lista) => new Set(lista.map((x) => x.id));
  const tipos = ids(d.tipos_ayuda), centros = ids(d.centros), zonas = ids(d.zonas);
  const soloTipos = (objeto) => {
    for (const clave in objeto) if (!tipos.has(clave)) delete objeto[clave];
  };
  d.centros.forEach((c) => { soloTipos(c.inventario); soloTipos(c.reserva); });
  d.zonas.forEach((z) => soloTipos(z.demanda));
  d.rutas = d.rutas.filter((r) => centros.has(r.origen) && zonas.has(r.destino));
  d.incompatibilidades = d.incompatibilidades.filter(
    (i) => centros.has(i.centro) && tipos.has(i.ayuda),
  );
}

// ------------------------------------------------------------ tablas editables
// Columna: { k, label, t: texto|num|bool|sel, ops, mapa, grupo, id, max }
// `mapa` indica que el valor vive en fila[mapa][k] (inventario, demanda...).

function campo(fila, col) {
  const valor = col.mapa ? fila[col.mapa]?.[col.k] : fila[col.k];
  const nombre = col.grupo ? `${col.grupo}: ${col.label}` : col.label;
  const poner = (nuevo) => {
    if (!col.mapa) fila[col.k] = nuevo;
    else if (nuevo === "") delete fila[col.mapa]?.[col.k];
    else (fila[col.mapa] ??= {})[col.k] = nuevo;
    marcarSucio();
  };

  if (col.t === "bool") {
    return h("input", {
      type: "checkbox", checked: valor ?? true, "aria-label": nombre,
      onchange: (e) => poner(e.target.checked),
    });
  }
  if (col.t === "sel") {
    const opciones = col.ops.map((o) => h("option", { value: o }, o));
    if (!valor) opciones.unshift(h("option", { value: "" }, "Elegir"));
    else if (!col.ops.includes(valor)) opciones.push(h("option", { value: valor }, `${valor} (no existe)`));
    const select = h("select", { "aria-label": nombre, onchange: (e) => poner(e.target.value) }, opciones);
    select.value = valor ?? "";
    return select;
  }
  if (col.t === "num") {
    return h("input", {
      type: "number", min: 0, max: col.max, step: "any", value: valor ?? "", "aria-label": nombre,
      onchange: (e) => poner(e.target.value === "" ? (col.mapa ? "" : 0) : Number(e.target.value)),
    });
  }
  return h("input", {
    type: "text", value: valor ?? "", "aria-label": nombre,
    onchange: (e) => {
      const nuevo = e.target.value.trim();
      poner(nuevo);
      if (col.id) {
        if (valor && nuevo) col.id(valor, nuevo);
        pintar();
      }
    },
  });
}

function tabla(filas, cols, { nueva, textoNueva, vacio, bloqueo }) {
  const cabeza = h("thead");
  if (cols.some((c) => c.grupo)) {
    const grupos = [];
    for (const col of cols) {
      const ultimo = grupos.at(-1);
      if (ultimo && ultimo.grupo === col.grupo) ultimo.n += 1;
      else grupos.push({ grupo: col.grupo, n: 1 });
    }
    cabeza.append(h("tr", {},
      grupos.map((g) => h(g.grupo ? "th" : "td", { colSpan: g.n, scope: g.grupo && "colgroup", class: g.grupo && "grupo" }, g.grupo)),
      h("td")));
  }
  cabeza.append(h("tr", {},
    cols.map((c) => h("th", { scope: "col" }, c.label)),
    h("th", { scope: "col" }, h("span", { class: "oculto" }, "Acciones"))));

  const cuerpo = h("tbody", {}, filas.map((fila, i) => h("tr", {},
    cols.map((col) => h("td", {}, campo(fila, col))),
    h("td", {}, h("button", {
      type: "button", class: "quitar",
      "aria-label": `Quitar ${fila.id ?? `${fila.origen ?? fila.centro} → ${fila.destino ?? fila.ayuda}`}`,
      onclick: () => { filas.splice(i, 1); podar(); marcarSucio(); pintar(); },
    }, "Quitar")))));
  if (!filas.length) cuerpo.append(h("tr", {}, h("td", { colSpan: cols.length + 1, class: "sin-filas" }, vacio)));

  return h("div", {},
    h("div", { class: "tabla" }, h("table", {}, cabeza, cuerpo)),
    bloqueo
      ? h("p", { class: "nota" }, bloqueo)
      : h("button", { type: "button", onclick: () => { filas.push(nueva()); marcarSucio(); pintar(); } }, textoNueva));
}

const bloque = (titulo, ayuda, ...contenido) =>
  h("section", { class: "bloque" }, h("h3", {}, titulo), ayuda && h("p", { class: "nota" }, ayuda), contenido);

// -------------------------------------------------------------------- paneles

const paneles = {
  ayudas(d, tipos) {
    return [
      bloque("Tipos de ayuda",
        "Marca “Divisible” si la ayuda puede fraccionarse (por ejemplo, litros de agua). Las indivisibles se envían en unidades enteras.",
        tabla(d.tipos_ayuda, [
          { k: "id", label: "Nombre", id: alRenombrar.tipo },
          { k: "divisible", label: "Divisible", t: "bool" },
          { k: "volumen", label: "Volumen por unidad", t: "num" },
          { k: "importancia", label: "Importancia", t: "num" },
        ], {
          nueva: () => ({ id: "", divisible: true, volumen: 1, importancia: 1 }),
          textoNueva: "Agregar tipo de ayuda",
          vacio: "Aún no hay tipos de ayuda. Agrega el primero para poder registrar inventarios y demandas.",
        })),
      bloque("Prioridades",
        "Un peso mayor hace que la zona tenga más relevancia en la decisión.",
        tabla(actual.prioridades, [
          { k: "id", label: "Prioridad", id: alRenombrar.prioridad },
          { k: "peso", label: "Peso", t: "num" },
        ], {
          nueva: () => ({ id: "", peso: 1 }),
          textoNueva: "Agregar prioridad",
          vacio: "Aún no hay prioridades. Agrega al menos una, por ejemplo “Alta” con peso 3.",
        }),
        h("label", { class: "opcion" },
          h("input", {
            type: "checkbox", checked: !!d.opciones.ponderar_por_poblacion,
            onchange: (e) => { d.opciones.ponderar_por_poblacion = e.target.checked; marcarSucio(); },
          }),
          "Dar más peso a las zonas con mayor población afectada")),
    ];
  },

  centros(d, tipos) {
    return [
      bloque("Centros de almacenamiento",
        tipos.length ? "La reserva es la cantidad que el centro debe conservar y no se despacha." : "Registra tipos de ayuda para poder ingresar inventarios.",
        tabla(d.centros, [
          { k: "id", label: "Centro", id: alRenombrar.centro },
          { k: "activo", label: "Activo", t: "bool" },
          { k: "cap_despacho", label: "Capacidad de despacho", t: "num" },
          ...tipos.map((t) => ({ k: t, label: t, t: "num", mapa: "inventario", grupo: "Inventario" })),
          ...tipos.map((t) => ({ k: t, label: t, t: "num", mapa: "reserva", grupo: "Reserva mínima" })),
        ], {
          nueva: () => ({ id: "", activo: true, cap_despacho: 0, inventario: {}, reserva: {} }),
          textoNueva: "Agregar centro",
          vacio: "Aún no hay centros. Agrega el primero.",
        })),
      bloque("Ayudas que un centro no puede despachar", null,
        tabla(d.incompatibilidades, [
          { k: "centro", label: "Centro", t: "sel", ops: d.centros.map((c) => c.id) },
          { k: "ayuda", label: "Tipo de ayuda", t: "sel", ops: tipos },
        ], {
          nueva: () => ({ centro: d.centros[0].id, ayuda: tipos[0] }),
          textoNueva: "Agregar restricción",
          vacio: "Ningún centro tiene ayudas restringidas.",
          bloqueo: d.centros.length && tipos.length ? null : "Necesitas al menos un centro y un tipo de ayuda para agregar una restricción.",
        })),
    ];
  },

  zonas(d, tipos) {
    const prioridades = actual.prioridades.map((p) => p.id).filter(Boolean);
    return [
      bloque("Zonas afectadas",
        "La cobertura mínima va de 0 a 1: con 0,3 la zona debe recibir al menos el 30 % de cada demanda.",
        tabla(d.zonas, [
          { k: "id", label: "Zona", id: alRenombrar.zona },
          { k: "poblacion", label: "Población afectada", t: "num" },
          { k: "prioridad", label: "Prioridad", t: "sel", ops: prioridades },
          { k: "cobertura_minima", label: "Cobertura mínima", t: "num", max: 1 },
          ...tipos.map((t) => ({ k: t, label: t, t: "num", mapa: "demanda", grupo: "Demanda" })),
        ], {
          nueva: () => ({ id: "", poblacion: 0, prioridad: prioridades[0], demanda: {}, cobertura_minima: 0 }),
          textoNueva: "Agregar zona",
          vacio: "Aún no hay zonas. Agrega la primera.",
          bloqueo: prioridades.length ? null : "Define al menos una prioridad antes de agregar zonas.",
        })),
    ];
  },

  rutas(d) {
    const centros = d.centros.map((c) => c.id).filter(Boolean);
    const zonas = d.zonas.map((z) => z.id).filter(Boolean);
    return [
      bloque("Rutas",
        "Desmarca “Habilitada” para bloquear una ruta: la solución no la usará.",
        tabla(d.rutas, [
          { k: "origen", label: "Centro de origen", t: "sel", ops: centros },
          { k: "destino", label: "Zona de destino", t: "sel", ops: zonas },
          { k: "disponible", label: "Habilitada", t: "bool" },
          { k: "costo", label: "Costo por unidad", t: "num" },
          { k: "capacidad", label: "Capacidad", t: "num" },
        ], {
          nueva: () => ({ origen: centros[0], destino: zonas[0], disponible: true, costo: 0, capacidad: 0 }),
          textoNueva: "Agregar ruta",
          vacio: "Aún no hay rutas. Sin rutas no se puede enviar ninguna ayuda.",
          bloqueo: centros.length && zonas.length ? null : "Necesitas al menos un centro y una zona para definir rutas.",
        })),
    ];
  },

  resultados: () => pintarResultado(),
};

// ----------------------------------------------------------------- resultados

function tablaFija(encabezados, filas) {
  return h("div", { class: "tabla" }, h("table", { class: "lectura" },
    h("thead", {}, h("tr", {}, encabezados.map((e) => h("th", { scope: "col" }, e)))),
    h("tbody", {}, filas.map((fila) => h("tr", {}, fila.map((celda, i) =>
      h(i ? "td" : "th", { scope: i ? null : "row", class: typeof celda === "number" ? "cifra" : null },
        typeof celda === "number" ? num(celda) : celda)))))));
}

// { fila: { tipo: cantidad } } → tabla fila × tipo
function matriz(primera, datos, extra = {}) {
  const tipos = Object.keys(Object.values(datos)[0] ?? {});
  const [tituloExtra, valores] = Object.entries(extra)[0] ?? [];
  return tablaFija(
    [primera, ...tipos, tituloExtra].filter(Boolean),
    Object.entries(datos).map(([nombre, fila]) =>
      [nombre, ...tipos.map((t) => fila[t] ?? 0), ...(valores ? [valores[nombre] ?? 0] : [])]));
}

function barras(porcentajes, detalle = () => null) {
  return h("div", { class: "barras" }, Object.entries(porcentajes).map(([nombre, pct]) =>
    h("div", { class: "barra-fila" },
      h("span", { class: "barra-nombre" }, nombre, detalle(nombre)),
      h("div", { class: "barra", role: "img", "aria-label": pct == null ? `${nombre}: sin demanda` : `${nombre}: ${num(pct)} % cubierto` },
        pct == null ? null : h("i", { style: `width:${pct}%` })),
      h("span", { class: "barra-pct" }, pct == null ? "Sin demanda" : `${num(pct)} %`))));
}

function pintarResultado() {
  const r = resultado;
  if (!r) {
    return [bloque("Sin resultados todavía",
      "Completa los datos y usa “Optimizar distribución” para calcular la propuesta de envíos.")];
  }
  const modelo = r.n_variables == null ? null : h("dl", { class: "modelo" },
    [["Variables", r.n_variables], ["Variables enteras", r.n_variables_enteras],
     ["Restricciones", r.n_restricciones], ["Tiempo de solución (s)", r.tiempo_s],
     ["Valor de la función objetivo", r.valor_objetivo]]
      .map(([nombre, valor]) => h("div", {}, h("dt", {}, nombre), h("dd", {}, num(valor)))));

  if (r.cobertura_global_pct == null) {
    return [bloque(`Estado de la solución: ${r.estado}`,
      "El solver no entregó una distribución. Revisa lo siguiente y vuelve a optimizar.",
      h("ul", { class: "errores" }, (r.errores ?? []).map((e) => h("li", {}, e))), modelo)];
  }

  const zonas = Object.fromEntries(actual.datos.zonas.map((z) => [z.id, z]));
  const noAtendida = new Map(r.demanda_no_atendida.map((x) => [`${x.zona}|${x.tipo_ayuda}`, x.cantidad]));
  const totalNoAtendido = r.demanda_no_atendida.reduce((suma, x) => suma + x.cantidad, 0);

  return [
    resultadoDesactualizado
      ? h("p", { class: "desactualizado" }, "Los datos cambiaron después de esta optimización. Vuelve a optimizar para actualizar los resultados.")
      : null,
    h("section", { class: "bloque resumen" },
      h("p", { class: "cobertura-global" },
        h("strong", {}, `${num(r.cobertura_global_pct)} %`),
        " de la demanda total queda cubierta"),
      h("dl", { class: "modelo" },
        [["Estado de la solución", r.estado],
         ["Cobertura ponderada por prioridad", r.cobertura_ponderada_pct == null ? "—" : `${num(r.cobertura_ponderada_pct)} %`],
         ["Costo total de transporte", num(r.costo_total)],
         ["Demanda no atendida (unidades)", num(totalNoAtendido)]]
          .map(([nombre, valor]) => h("div", {}, h("dt", {}, nombre), h("dd", {}, valor))))),
    bloque("Cobertura por zona", "La parte rayada es la demanda que queda sin cubrir.",
      barras(r.cobertura_por_zona_pct, (z) => zonas[z] && h("small", {}, zonas[z].prioridad))),
    bloque("Cobertura por tipo de ayuda", null, barras(r.cobertura_por_tipo_pct)),
    bloque("Demanda atendida y no atendida", null,
      tablaFija(["Zona", "Tipo de ayuda", "Demanda", "Atendida", "No atendida", "Cobertura"],
        r.demanda_atendida.map((x) => {
          const falta = noAtendida.get(`${x.zona}|${x.tipo_ayuda}`) ?? 0;
          const demanda = x.cantidad + falta;
          return [x.zona, x.tipo_ayuda, demanda, x.cantidad, falta, `${num(demanda ? (100 * x.cantidad) / demanda : 100)} %`];
        }))),
    bloque("Rutas utilizadas", null,
      tablaFija(["Origen", "Destino", "Carga (volumen)", "Costo", "Ayudas enviadas"],
        r.rutas_usadas.map((x) => [x.origen, x.destino, x.carga, x.costo,
          Object.entries(x.detalle).map(([tipo, q]) => `${tipo}: ${num(q)}`).join(", ")]))),
    bloque("Cantidades enviadas desde cada centro", null,
      matriz("Centro", r.enviado_por_centro, { "Carga despachada (volumen)": r.carga_despachada_por_centro })),
    bloque("Cantidades recibidas por cada zona", null, matriz("Zona", r.recibido_por_zona)),
    bloque("Inventario restante en cada centro", null, matriz("Centro", r.inventario_restante)),
    bloque("Tamaño del modelo", null, modelo),
  ];
}

// ------------------------------------------------------------------- pantalla

function pintar() {
  $("#lista").replaceChildren(...(escenarios.length
    ? escenarios.map((e) => h("li", {}, h("button", {
        type: "button", "aria-current": actual?.id === e.id ? "true" : null,
        onclick: () => accion(() => abrir(e.id)),
      }, e.nombre, h("small", {}, e.id))))
    : [h("li", { class: "nota" }, "Aún no hay escenarios.")]));

  $("#vacio").hidden = !!actual;
  $("#editor").hidden = !actual;
  if (!actual) return;

  $("#titulo").textContent = actual.nombre;
  $("#estado").textContent = sucio ? "Cambios sin guardar" : "Todo guardado";
  $("#pestanas").replaceChildren(...PESTANAS.map(([clave, texto]) => h("button", {
    type: "button", "aria-current": pestana === clave ? "page" : null,
    onclick: () => { pestana = clave; pintar(); },
  }, texto)));

  const tipos = actual.datos.tipos_ayuda.map((t) => t.id).filter(Boolean);
  $("#panel").replaceChildren(...paneles[pestana](actual.datos, tipos).filter(Boolean));
}

function cargar(documento) {
  actual = documento;
  actual.prioridades = Object.entries(documento.datos.prioridades).map(([id, peso]) => ({ id, peso }));
  sucio = false;
  resultado = null;
  resultadoDesactualizado = false;
  $("#aviso").hidden = true;
}

async function refrescarLista() {
  escenarios = await api("/escenarios");
}

async function abrir(id) {
  if (sucio && !confirm("Hay cambios sin guardar en este escenario. ¿Salir sin guardarlos?")) return;
  cargar(await api(`/escenarios/${id}`));
  pestana = "ayudas";
  pintar();
}

async function guardar() {
  const { prioridades, datos } = actual;
  await api(`/escenarios/${actual.id}`, {
    method: "PUT",
    json: { ...datos, prioridades: Object.fromEntries(prioridades.filter((p) => p.id).map((p) => [p.id, p.peso])) },
  });
  sucio = false;
  $("#estado").textContent = "Todo guardado";
}

async function importar(id, archivo) {
  const formulario = new FormData();
  formulario.append("archivo", archivo);
  return api(`/escenarios/${id}/importar`, { method: "POST", body: formulario });
}

// -------------------------------------------------------------------- eventos

$("#b-guardar").onclick = () => accion(async () => {
  await guardar();
  avisar("ok", "Cambios guardados");
});

$("#b-validar").onclick = () => accion(async () => {
  await guardar();
  const v = await api(`/escenarios/${actual.id}/validar`, { method: "POST" });
  if (v.valido) avisar("ok", "Los datos son válidos. Ya puedes optimizar la distribución.");
  else avisar("error", "Corrige estos datos antes de optimizar", v.errores);
});

$("#b-optimizar").onclick = () => accion(async () => {
  await guardar();
  resultado = await api(`/escenarios/${actual.id}/optimizar`, { method: "POST" });
  resultadoDesactualizado = false;
  if (resultado.estado === "Datos invalidos") {
    avisar("error", "Corrige estos datos antes de optimizar", resultado.errores);
    resultado = null;
  } else {
    $("#aviso").hidden = true;
    pestana = "resultados";
  }
  pintar();
});

$("#b-importar").onclick = () => $("#archivo").click();
$("#archivo").onchange = (e) => accion(async () => {
  const archivo = e.target.files[0];
  e.target.value = "";
  if (!archivo || !confirm(`Cargar “${archivo.name}” reemplaza todos los datos de este escenario. ¿Continuar?`)) return;
  cargar(await importar(actual.id, archivo));
  pintar();
  avisar("ok", `Datos cargados desde ${archivo.name}`);
});

$("#b-eliminar").onclick = () => accion(async () => {
  if (!confirm(`¿Eliminar el escenario “${actual.nombre}”? Esta acción no se puede deshacer.`)) return;
  await api(`/escenarios/${actual.id}`, { method: "DELETE" });
  actual = null;
  sucio = false;
  await refrescarLista();
  pintar();
});

$("#nuevo").onsubmit = (e) => {
  e.preventDefault();
  const formulario = e.target;
  accion(async () => {
    if (sucio && !confirm("Hay cambios sin guardar en este escenario. ¿Salir sin guardarlos?")) return;
    const id = formulario.id.value.trim();
    const archivo = formulario.archivo.files[0];
    let documento = await api("/escenarios", { method: "POST", json: { id, nombre: formulario.nombre.value.trim() || null } });
    await refrescarLista();
    let errorArchivo = null;
    if (archivo) {
      try { documento = await importar(id, archivo); } catch (error) { errorArchivo = error; }
    }
    cargar(documento);
    pestana = "ayudas";
    formulario.reset();
    pintar();
    if (errorArchivo) {
      avisar("error", "El escenario se creó vacío porque el archivo tiene problemas", String(errorArchivo.message).split("\n"));
    }
  });
};

window.addEventListener("beforeunload", (e) => { if (sucio) e.preventDefault(); });

accion(async () => {
  await refrescarLista();
  pintar();
});

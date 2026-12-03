# 16. Informe técnico


## Integrantes

| Integrante | Código |
|---|---:|
| Juan David Quintero Garcia | 2559710 |
| Juan Jose Ospina | 2559711 |
| Miguel Angel Arboleda | 2160253 |

## 1. Descripción del problema

El sistema apoya la distribución de ayudas humanitarias desde varios centros de almacenamiento hacia zonas afectadas. Cada centro tiene inventario y capacidad de despacho; cada zona tiene demandas por tipo de ayuda y una prioridad; y cada ruta centro-zona puede estar habilitada o bloqueada, con costo y capacidad propios. Como la disponibilidad puede ser menor que la demanda, el sistema calcula qué cantidades enviar y qué demanda queda sin atender.

La aplicación permite crear y editar escenarios, importarlos desde JSON o CSV, validarlos, optimizarlos con PuLP/CBC y consultar la cobertura y los envíos desde una interfaz web. Los datos del problema son configurables y no se fija en el código una cantidad determinada de centros, zonas o tipos de ayuda.

## 2. Supuestos realizados

1. Los datos de inventario, demanda, capacidades, costos, volúmenes y pesos son no negativos y finitos; los pesos de prioridad deben ser estrictamente positivos.
2. Una ruta se identifica por un par centro-zona. Si no existe una ruta o está bloqueada, no se puede enviar por ella.
3. El volumen de cada unidad de ayuda convierte cantidades en carga para las capacidades de despacho y de ruta.
4. Las reservas de inventario se descuentan de lo que puede despacharse.
5. Las ayudas indivisibles se representan con variables enteras; las divisibles, con variables continuas no negativas.
6. La demanda atendida más la no atendida es igual a la demanda registrada.
7. La cobertura mínima se aplica a cada combinación zona-tipo de ayuda y debe ser factible con las capacidades disponibles. Si no lo es, el solver puede declarar el modelo infactible.
8. Por defecto, las prioridades afectan el peso de cobertura. La opción `ponderar_por_poblacion` modifica además el peso según la población relativa de la zona.
9. El costo de transporte es lineal: costo unitario multiplicado por las unidades enviadas. El código no multiplica el costo por el volumen del artículo.
10. El modelo es estático: no representa periodos, tiempos de viaje, incertidumbre ni cambios de inventario durante la operación.

## 3. Conjuntos e índices

- $C$: centros de almacenamiento, índice $c$.
- $Z$: zonas afectadas, índice $z$.
- $K$: tipos de ayuda, índice $k$.
- $A \subseteq C\times Z$: rutas existentes, habilitadas y con capacidad positiva.
- $A_k \subseteq A$: rutas en las que el centro es compatible con el tipo de ayuda $k$ y tiene inventario disponible para despachar.

## 4. Parámetros

- $d_{zk}$: demanda de ayuda $k$ en zona $z$.
- $I_{ck}$: inventario de ayuda $k$ en centro $c$.
- $R_{ck}$: reserva de inventario de ayuda $k$ en centro $c$.
- $D_c$: capacidad de despacho del centro $c$.
- $U_{cz}$: capacidad de la ruta $(c,z)$.
- $v_k$: volumen por unidad de ayuda $k$.
- $q_{cz}$: costo unitario de envío por la ruta $(c,z)$.
- $w_z$: peso de prioridad de la zona $z$.
- $p_k$: importancia configurada para el tipo $k$.
- $\beta_z$: fracción mínima de cobertura requerida en zona $z$ (entre 0 y 1).
- $e_k$: indica si el tipo $k$ es indivisible.
- $b_{zk}=w_zp_k/d_{zk}$ para demandas positivas; con ponderación poblacional activada, $w_z$ se multiplica por la población relativa definida en el código.
- $\epsilon$: coeficiente pequeño calculado por el programa para incorporar costo como término secundario en la función objetivo.

## 5. Variables de decisión

- $x_{czk}\ge 0$: cantidad de ayuda $k$ enviada del centro $c$ a la zona $z$. Solo se crea para rutas habilitadas, centros activos, tipos compatibles y demandas positivas con inventario disponible. Es entera si el tipo es indivisible y continua en caso contrario.
- $s_{zk}\ge 0$: cantidad de demanda de ayuda $k$ que queda sin atender en la zona $z$, con $s_{zk}\le d_{zk}$. Tiene el mismo dominio entero/continuo que el tipo de ayuda.

La cantidad atendida es $d_{zk}-s_{zk}$.

## 6. Función objetivo

La implementación maximiza cobertura ponderada y resta un término de costo:

$$\max\quad \sum_{z\in Z}\sum_{k\in K:d_{zk}>0} b_{zk}(d_{zk}-s_{zk})
-\epsilon\sum_{(c,z)\in A}\sum_{k:(c,z,k)\text{ admisible}}q_{cz}x_{czk}.$$

Dividir por $d_{zk}$ hace que el beneficio de cada unidad represente cobertura proporcional de esa demanda. Los pesos de prioridad y de importancia aumentan la relevancia de las necesidades configuradas. En el código, el costo desempata en la intención del diseño; como se suma sobre muchos envíos, **no es una garantía matemática de optimización lexicográfica**. Si se exige que nunca se sacrifique cobertura por reducir costo, debe implementarse optimización en dos fases o una cota formal para el coeficiente.

## 7. Restricciones

### Balance entre envío y demanda

$$\sum_{c:(c,z)\in A_k}x_{czk}+s_{zk}=d_{zk}\qquad \forall z,k:d_{zk}>0.$$

### Inventario disponible luego de reservas

$$\sum_{z:(c,z)\in A_k}x_{czk}\le I_{ck}-R_{ck}\qquad \forall c,k.$$

### Capacidad de despacho del centro

$$\sum_{z\in Z}\sum_{k\in K}v_kx_{czk}\le D_c\qquad \forall c.$$

### Capacidad de las rutas

$$\sum_{k\in K}v_kx_{czk}\le U_{cz}\qquad \forall(c,z)\in A.$$

### Cobertura mínima

$$d_{zk}-s_{zk}\ge \beta_zd_{zk}\qquad \forall z,k:d_{zk}>0.$$

Para ayudas indivisibles, el lado derecho se redondea hacia arriba. Las rutas bloqueadas se excluyen del conjunto de variables. La no negatividad se fija en el dominio de las variables y las restricciones de balance impiden atender más que la demanda. La integralidad de $x$ y $s$ para ayudas indivisibles implementa la condición de indivisibilidad.

## 8. Explicación del modelo

El optimizador recibe un escenario como diccionario, lo valida, construye un modelo de maximización en PuLP, lo resuelve con CBC e interpreta las variables para producir indicadores legibles. El uso de $s_{zk}$ permite modelar explícitamente faltantes: si los recursos no alcanzan, el modelo asigna qué demanda queda sin cubrir respetando las capacidades y priorizando las coberturas según los pesos.

Las rutas bloqueadas no generan variables de envío. Los centros inactivos, las incompatibilidades y los pares sin demanda o sin inventario tampoco generan variables. Esto reduce el tamaño del modelo.

## 9. Justificación de las decisiones de modelamiento

- La variable de faltante hace posible representar demanda parcialmente insatisfecha sin volver infactible el modelo por falta de recursos.
- Los pesos por prioridad traducen la importancia de cada zona a un beneficio cuantificable. Los pesos por tipo distinguen la importancia relativa de las ayudas.
- La normalización por demanda busca comparar fracciones de cobertura entre necesidades de distinto tamaño.
- Las capacidades de despacho y ruta se expresan en unidades de carga usando el volumen por tipo.
- Las reservas, incompatibilidades y coberturas mínimas aportan restricciones operativas adicionales.
- La integralidad se aplica a ayudas declaradas indivisibles. El problema general es de programación lineal entera mixta (PLEM) cuando conviven tipos divisibles e indivisibles; es PLE si todas las decisiones son enteras.
- CBC se utiliza como solver y PuLP como interfaz de construcción del modelo; el equipo no implementa Simplex ni Branch and Bound desde cero.

## 10. Arquitectura del software

La solución está separada en capas:

```text
Frontend (HTML, CSS, JavaScript)
        | HTTP/JSON
        v
API FastAPI: controllers -> DTO -> services -> domain
                                  |              |
                                  |              +-> repositories -> JSON por escenario
                                  +-> Modelo/optimizador.py -> PuLP -> CBC
```

- **Frontend:** formularios de escenarios, ayudas, prioridades, centros, zonas y rutas; carga de archivos; validación; visualización de resultados.
- **Controllers:** endpoints REST, códigos HTTP y conversión de errores.
- **DTO:** estructura y validación de forma de las peticiones.
- **Services:** reglas de aplicación y coordinación entre dominio, persistencia e inicialización del optimizador.
- **Domain:** estructura, validación cruzada y operaciones CRUD del escenario.
- **Repositories:** almacenamiento de un archivo JSON por escenario.
- **Modelo:** validación del escenario, construcción, resolución e interpretación del modelo matemático.

La interfaz se sirve desde FastAPI. También se incluye una configuración Docker Compose para ejecutar el servicio.

## 11. Tecnologías utilizadas

- Python 3 y FastAPI para la API REST.
- Pydantic para los DTO y la validación de datos de entrada.
- PuLP 2.9.0 como interfaz de modelamiento matemático.
- CBC como solver.
- HTML, CSS y JavaScript sin paso de compilación para la interfaz.
- JSON como almacenamiento de escenarios; JSON y CSV como formatos de importación.
- Docker y Docker Compose como alternativa de ejecución.

## 12. Solver seleccionado

Se utiliza CBC a través de PuLP. El código busca primero un ejecutable `cbc` del sistema y, si no encuentra uno, usa el CBC incluido por PuLP. La configuración normal establece un límite de 60 segundos y brecha relativa cero. Para declarar la solución aceptada, la función de alto nivel exige que el estado sea `Optimal`; ante otro estado devuelve la información del solver y no presenta los indicadores completos.

## 13. Descripción de las instancias de prueba

El repositorio incluye un escenario conceptual con 3 centros, 5 zonas y 4 tipos de ayuda, además de una ruta bloqueada, una incompatibilidad, reserva de inventario y una cobertura mínima.

También incluye `Modelo/pruebas.py`, que genera instancias reproducibles con semilla 7 y una matriz de tamaño:

| Instancia | Centros | Zonas | Tipos |
|---|---:|---:|---:|
| Pequeña | 3 | 5 | 3 |
| Mediana | 5 | 12 | 5 |
| Grande | 10 | 30 | 8 |
| Grande+ | 15 | 50 | 10 |

Las instancias generadas usan rutas aleatorias, capacidades, costos y una mezcla de ayudas divisibles e indivisibles. La ejecución compartida se realizó en un equipo con procesador AMD Ryzen 5 5600, 16 GB de RAM a 2666 MHz, GPU NVIDIA RTX 3060 de 12 GB y unidad NVMe de 500 GB, dentro de un entorno virtual de Python. CBC resuelve el modelo con CPU; no se reporta uso de la GPU. El entorno reportado usa Python 3.14.5 y PuLP 2.9.0; el ejecutable indicado por PuLP es `cbc.exe` incluido en el entorno virtual para Windows de 64 bits.

## 14. Resultados experimentales

El script `Modelo/pruebas.py` imprime variables, variables enteras, restricciones, tiempo, valor del objetivo, cobertura global y demanda no atendida. La tabla resume la corrida que compartió el grupo. Los tiempos dependen del equipo, el solver y la carga del sistema; se reportan como observación de esa ejecución.

| Instancia | Variables | Enteras | Restricciones | Tiempo (s) | Objetivo | Cobertura (%) | Demanda no atendida |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pequeña | 48 | 32 | 38 | 0.018 | 53.585 | 63.1 | 178 |
| Mediana | 285 | 228 | 135 | 0.037 | 147.709 | 60.3 | 752 |
| Grande | 1,856 | 1,160 | 532 | 0.147 | 445.460 | 35.3 | 5,024 |
| Grande+ | 5,770 | 3,462 | 1,192 | 0.293 | 816.469 | 28.2 | 11,331 |

En el escenario conceptual, el solver reportó estado `Optimal`, 60 variables (44 enteras), 49 restricciones, objetivo 45.1798, tiempo 0.045 s, cobertura global 83.24%, cobertura ponderada 80.22% y costo total 1,561. Las coberturas por zona fueron Z1 94.7%, Z2 86.1%, Z3 85.7%, Z4 100% y Z5 13.3%. Por tipo: Mercado 41.0%, Agua 89.6%, Aseo 100% y Primera infancia 77.6%. La ruta C1 a Z3 estaba bloqueada y no aparece en los envíos reportados.

El aumento del tamaño de las instancias coincide con el aumento de variables y restricciones. En esta corrida, el tiempo reportado creció de 0.018 s para la instancia pequeña a 0.293 s para Grande+, y las cuatro instancias generadas alcanzaron el estado `Optimal` según la salida compartida. La cobertura global baja del 63.1% al 28.2% y la demanda no atendida aumenta porque las instancias grandes acumulan más demanda que recursos disponibles; por tanto, la diferencia de cobertura no demuestra por sí sola una pérdida de calidad del solver. La instancia conceptual muestra que la prioridad no garantiza atender más a cada zona: la distribución también está limitada por inventario, costos, compatibilidades y rutas.

Los conteos y tiempos describen una corrida con semilla 7, no un promedio de varias ejecuciones. Para una comparación más estable, se pueden repetir las corridas con varias semillas y reportar promedio y dispersión. Los tiempos de las instancias pequeñas son muy breves y pueden variar por carga del sistema.

## 15. Análisis del comportamiento computacional

El número de variables de envío depende del número de rutas habilitadas y de los tipos de ayuda con demanda e inventario compatibles; además se crea una variable de faltante por necesidad con demanda positiva. Las restricciones principales crecen con centros, tipos, rutas y necesidades. Las variables enteras hacen que los escenarios con ayudas indivisibles puedan requerir más trabajo de búsqueda que un modelo completamente continuo.

El aumento del tamaño de las instancias coincide con el aumento de variables y restricciones. En la corrida compartida, el tiempo reportado creció de 0.018 s para la instancia pequeña a 0.293 s para Grande+, mientras que la proporción de variables enteras se mantuvo alrededor de 60–80%. Todas las instancias generadas reportaron solución óptima. La cobertura global baja y los faltantes aumentan al crecer los escenarios porque la demanda total supera cada vez más los recursos disponibles; esto no indica por sí solo una pérdida de calidad del solver.

## 16. Análisis de la instancia reducida mediante Branch and Bound

El repositorio contiene `BranchAndBoundManual/instancia_bb.json`, una instancia reducida con un centro, dos zonas y dos ayudas indivisibles. También contiene `instancia_bb.lp` y `bb_manual.py`, un programa que relaja las variables a continuas por nodo, selecciona una variable fraccionaria, crea ramas con piso y techo y usa CBC para resolver las relajaciones.

La corrida de `bb_manual.py` reportó una relajación inicial con cota 6.7500 y solución fraccionaria $x_{C1,Z1,A}=2.3333$. La solución completa de la relajación es $x_{C1,Z1,A}=2.3333$, $x_{C1,Z1,B}=3$, $x_{C1,Z2,A}=0$, $x_{C1,Z2,B}=2$; los faltantes son $s_{Z1,A}=1.6667$, $s_{Z1,B}=0$, $s_{Z2,A}=3$, $s_{Z2,B}=0$. Se ramificó en $x_{C1,Z1,A}\le2$ (rama a) y $x_{C1,Z1,A}\ge3$ (rama b). La rama b tuvo cota 6.2500 y se podó al quedar por debajo del incumbente final 6.5000. En la rama a, la relajación dio $x_{C1,Z2,A}=0.3333$; la rama $x_{C1,Z2,A}\le0$ produjo la primera solución entera, de valor 6.5000. Esa solución es óptima porque las cotas de los demás nodos abiertos no superaron 6.5000.

El recorrido completo del programa fue:

| Nodo | Restricciones de ramificación relevantes | Cota LP | Resultado |
|---|---|---:|---|
| P0 | Ninguna | 6.7500 | Fraccionaria: Z1_A = 2.3333; ramifica |
| Pa | Z1_A max. 2 | 6.7222 | Fraccionaria: Z2_A = 0.3333; ramifica |
| Pb | Z1_A min. 3 | 6.2500 | Poda por cota: no supera 6.5000 |
| Pa.a | Z1_A max. 2, Z2_A max. 0 | 6.5000 | Solución entera; nuevo incumbente |
| Pa.b | Z1_A max. 2, Z2_A min. 1 | 6.6667 | Fraccionaria; ramifica Z1_A |
| Pa.b.a | Z1_A max. 1, Z2_A min. 1 | 6.6389 | Fraccionaria; ramifica Z2_A |
| Pa.b.b | Z1_A = 2, Z2_A min. 1 | 6.1667 | Poda por cota |
| Pa.b.a.a | Z1_A max. 1, Z2_A = 1 | 6.4167 | Poda por cota |
| Pa.b.a.b | Z1_A max. 1, Z2_A min. 2 | 6.5833 | Fraccionaria; ramifica Z1_A |
| Pa.b.a.b.a | Z1_A max. 0, Z2_A min. 2 | 6.5556 | Fraccionaria; ramifica Z2_A |
| Pa.b.a.b.b | Z1_A = 1, Z2_A min. 2 | 6.0833 | Poda por cota |
| Pa.b.a.b.a.a | Z1_A max. 0, Z2_A = 2 | 6.3333 | Poda por cota |
| Pa.b.a.b.a.b | Z1_A max. 0, Z2_A min. 3 | 6.0000 | Poda por cota |

Los nombres Z1_A y Z2_A representan las variables de envío del centro C1 para la ayuda A a las zonas Z1 y Z2. Las cotas provienen de las relajaciones lineales. En maximización son cotas superiores; por eso se poda un nodo cuando su cota no supera el valor de la mejor solución entera conocida. El programa recorrió los nodos por mejor cota primero, así que el orden de impresión no es un recorrido de profundidad.

La solución entera reportada es $x_{C1,Z1,A}=2$, $x_{C1,Z1,B}=3$, $x_{C1,Z2,B}=2$ y los demás envíos son cero. En términos de faltantes: Z1 queda con 2 unidades de A sin atender; Z2 queda con 3 unidades de A sin atender; las demandas de B se cubren completamente. La carga despachada es $2(3)+3(2)+2(2)=16$, menor que la capacidad del centro, 17. El valor objetivo es 6.5000. Los costos de transporte son cero en esta instancia. Al ejecutar el optimizador principal sobre el mismo JSON se obtuvo `Optimal`, 8 variables, 9 restricciones, objetivo 6.5 y los mismos envíos y faltantes; por tanto, ambos procedimientos coinciden.

### Formulación de la instancia reducida

Sean $x_{1A},x_{1B}$ las unidades de A y B enviadas a Z1, y $x_{2A},x_{2B}$ las enviadas a Z2. Sean $s_{1A},s_{1B},s_{2A},s_{2B}$ los faltantes correspondientes. Las prioridades son Alta=3 y Media=2; las demandas de A son 4 en Z1 y 3 en Z2, y las de B son 3 en Z1 y 2 en Z2. Cada unidad A ocupa 3 unidades de capacidad y cada B ocupa 2. El inventario es 7 de A y 5 de B; la capacidad del centro es 17. Las dos rutas tienen capacidad 20 y costo cero.

La formulación entera es:

$$\max\quad 10-0.75s_{1A}-s_{1B}-\frac{2}{3}s_{2A}-s_{2B}$$

sujeto a los balances de demanda:

$$x_{1A}+s_{1A}=4,\quad x_{1B}+s_{1B}=3,\quad x_{2A}+s_{2A}=3,\quad x_{2B}+s_{2B}=2;$$

inventarios:

$$x_{1A}+x_{2A}\le7,\qquad x_{1B}+x_{2B}\le5;$$

despacho y capacidades de rutas:

$$3x_{1A}+2x_{1B}+3x_{2A}+2x_{2B}\le17,$$
$$3x_{1A}+2x_{1B}\le20,\qquad3x_{2A}+2x_{2B}\le20;$$

y dominios enteros $x_{ij},s_{ij}\in\mathbb{Z}_{\ge0}$, con $s_{1A}\le4$, $s_{1B}\le3$, $s_{2A}\le3$ y $s_{2B}\le2$. La constante 10 corresponde al beneficio de cubrir todas las demandas ponderadas. Como los costos de ruta son cero, no afectan este objetivo.

La relajación lineal conserva las mismas restricciones y función objetivo, pero sustituye los dominios enteros por $x_{ij},s_{ij}\in\mathbb{R}_{\ge0}$. Su valor óptimo es 6.75 y sus valores completos se presentan arriba. En cada nodo se agregan las cotas de ramificación a esta formulación relajada.

El script sirve para verificar los cálculos; el equipo debe poder explicar manualmente las relajaciones y las cotas de los primeros niveles. Completen el desarrollo manual solicitado por el curso:

1. **Formulación entera:** incluir función objetivo, balance, inventarios, despacho, capacidades de ruta y dominios enteros de la instancia.
2. **Relajación lineal:** sustituir los dominios enteros por dominios continuos.
3. **Solución de la relajación:** cota 6.7500; envíos $x_{Z1,A}=2.3333$, $x_{Z1,B}=3$, $x_{Z2,A}=0$, $x_{Z2,B}=2$; faltantes $s_{Z1,A}=1.6667$, $s_{Z1,B}=0$, $s_{Z2,A}=3$, $s_{Z2,B}=0$.
4. **Variable fraccionaria elegida:** $x_{C1,Z1,A}=2.3333$; ramas $x\le2$ y $x\ge3$.
5. **Ramificación:** para una variable $x^*=r$ no entera, crear ramas $x\le\lfloor r\rfloor$ y $x\ge\lceil r\rceil$.
6. **Primeros niveles del árbol:** la tabla anterior registra los nodos impresos por el programa. Para la defensa, explicar cómo las cotas se obtienen al resolver cada relajación y cómo se actualiza el incumbente.
7. **Cotas y podas:** en maximización, el óptimo de la relajación es una cota superior del nodo. Podar si el nodo es infactible, si su cota no supera la mejor solución entera conocida, o si su solución ya es entera.
8. **Comparación:** el árbol y el optimizador principal reportan óptimo entero 6.5000 con envíos Z1_A=2, Z1_B=3 y Z2_B=2, y los mismos faltantes.

No se debe afirmar que el árbol ya fue desarrollado a mano solo porque existe el script automático. Incorporar capturas o cálculos legibles del árbol y comprobar que la formulación coincide con la instancia JSON.

## 17. Conclusiones

La solución implementa un flujo completo desde la gestión de un escenario hasta la optimización y presentación de una distribución. El modelo representa faltantes, prioridades, inventarios, reservas, capacidades, rutas bloqueadas, incompatibilidades, tipos de ayuda divisibles e indivisibles, y coberturas mínimas.

Las pruebas compartidas muestran que CBC resolvió las instancias generadas hasta 15 centros, 50 zonas y 10 tipos de ayuda en menos de un segundo en la máquina descrita. Al crecer la demanda más rápido que los recursos, cayó la cobertura global y aumentaron los faltantes, lo que concuerda con el propósito del modelo de distribuir recursos escasos. Antes de entregar, anexar el análisis manual de Branch and Bound y guardar evidencia de la corrida.

### Limitaciones y trabajo futuro

- El costo se modela por unidad enviada y se incorpora con un coeficiente pequeño; conviene precisar el compromiso entre costo y cobertura o usar una optimización por fases.
- La interpretación de `inventario_restante` resta lo enviado al inventario total, por lo que incluye como restante la reserva; conviene distinguir inventario físicamente restante de inventario disponible para despacho en los resultados.
- El resultado presenta cobertura global no ponderada y cobertura ponderada; al defender el modelo, explicar que la función objetivo maximiza la segunda noción y que ambas métricas responden preguntas diferentes.
- El modelo no contempla varios periodos, incertidumbre ni optimización de tiempos de llegada.

## Referencias internas del proyecto

- `Modelo/optimizador.py`: validación, formulación, ejecución e interpretación.
- `Modelo/escenario_conceptual.json`: escenario conceptual.
- `Modelo/pruebas.py`: generador y medición de instancias.
- `BranchAndBoundManual/instancia_bb.json`: instancia reducida.
- `BranchAndBoundManual/bb_manual.py`: verificador automático del árbol.
- `API/` y `Frontend/`: API, validación de escenarios y aplicación web.

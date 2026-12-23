# Proyecto J · Japón 2026/27

App web instalable (PWA) con el itinerario del viaje a Japón (25 dic 2026 – 10 ene 2027): mapa, paradas por día, transporte entre paradas y enlaces a Google Maps.

**Web:** https://aruiz99senpai-lab.github.io/ProyectoJ/
Se instala desde el navegador del móvil con "Añadir a pantalla de inicio" (Android: "Instalar aplicación").

## Cómo funciona

| Pieza | Qué es |
|---|---|
| `index.html`, `style.css`, `app.js` | La app. Sin compilación: se edita y se sube tal cual. |
| `data/viaje.json` | Todos los datos: ciudades, días y paradas. La app lo lee y lo escribe en GitHub. |
| `comida.js` | Dibujos SVG de los platos del pasaporte gastronómico (estilo propio, sin imágenes externas). |
| `sw.js`, `manifest.webmanifest`, `icons/` | App instalable y funcionamiento sin conexión. |

- **Alojamiento:** GitHub Pages (gratis). Se publica solo al subir a la rama `main`, tarda alrededor de 1 minuto.
- **Mapa:** MapLibre + OpenFreeMap (estilo *positron*), sin clave. Nombres en español o romaji y colores washi.
- **Rutas reales** a pie y por carretera: OSRM de OpenStreetMap (`routing.openstreetmap.de`), sin clave. Se guardan en el navegador. Los tramos en tren, metro y Shinkansen se dibujan como una curva con aspecto de vía de tren, porque no hay rutas ferroviarias gratuitas.
- **Buscador de lugares:** Nominatim de OpenStreetMap.
- **Google Maps:** solo enlaces, sin API. Están el botón "Ruta del día" (a pie con todas las paradas en días de ciudad, en transporte público de la primera a la última parada en días de más de 30 km) y los botones "Cómo ir" (cada tramo con su modo de transporte) y "Maps" (cada parada).
- **Editar desde la app:** necesita una clave de GitHub (*fine-grained token*, Contents: Read and write, solo este repo), que se pega en el engranaje ⚙ una vez en cada dispositivo. Cada cambio hace un commit en `data/viaje.json`.
- **Atajos de URL:** `#dia-5` abre el día 5, `#itinerario` abre la lista, `#anadir` abre el formulario y `#pasaporte` abre el pasaporte gastronómico.

## Datos (`data/viaje.json`)

```json
{
  "version": 2,
  "cities": { "kioto": { "name": "Kioto", "color": "#e2728f" } },
  "days":   [ { "id": "d2", "title": "Kioto", "date": "2026-12-26", "city": "kioto", "notes": "…" } ],
  "stops":  [ { "id": "kyoto02", "day": "d2", "order": 2, "name": "Fushimi Inari-taisha",
                "query": "Fushimi Inari-taisha, Kioto", "lat": 34.97, "lng": 135.78,
                "time": "", "notes": "", "done": false, "city": "",
                "mode": "train", "legNotes": "JR Nara Line hasta Inari" } ]
}
```

- El número de cada día es su posición en `days`.
- **Días con dos rutas (Fuji visible / Fuji tapado):** el día lleva `variants: true` y `variant: "visible" | "cloudy"`, que es la ruta elegida y se cambia con el interruptor (con clave de GitHub se guarda para todos; sin clave, solo en ese dispositivo). Puede tener `visibleNotes` y `cloudyNotes`. Cada parada lleva `variant: "visible" | "cloudy"`, o nada si es de las dos rutas. Las paradas comunes del final usan `order: 99`.
- Las notas admiten enlaces con texto: `[Parking de Tōgendai](https://…)`.
- `query` es lo que se busca en Google Maps: el nombre y la ciudad, nunca coordenadas.
- `gmaps` (opcional) es un enlace de Google Maps propio de la parada: el botón «Maps» lo abre en lugar de buscar `query`. Si es un enlace largo con coordenadas, el formulario sitúa la parada con ellas.
- `mode` y `legNotes` describen cómo se llega a esa parada desde la anterior. Los modos son `walk`, `metro`, `train`, `shinkansen`, `bus`, `taxi`, `car` (coche de alquiler), `cable` (teleférico), `plane` y `other`.
- **Pasaporte gastronómico** (`food`): lista de platos `{id, group, name, jp, desc, price, q?, icon?, by}`. `people` es la lista de personas y `by` guarda quién ha probado cada plato (`{"Ana": true}`); cada dispositivo recuerda quién es (localStorage `jp-me`). `group` es `main`, `street`, `sweet`, `drink` o `local`. `icon` es la clave de un dibujo de `comida.js` (si falta, se usa el del `id` o el del grupo). El botón «Dónde» busca `q` (o el nombre en japonés) en Google Maps. Al tocar el dibujo se pone o quita el sello de la persona elegida en «¿Quién sella?»; junto a cada plato salen las iniciales de los demás que lo han probado. Sin clave de GitHub, los sellos se guardan solo en ese dispositivo. Es una página propia: pestaña «Pasaporte» en el móvil y botón «Pasaporte» en la cabecera en el ordenador. Desde ella se añaden, editan y borran platos.
- Cada parada toma el color de su `city` y, si no tiene, el de la ciudad del día. Así, por ejemplo, el tramo Kioto → Nagoya del día 3 sale en rosa.

## Colores por ciudad

| Ciudad | Color | Días |
|---|---|---|
| Llegada y vuelta | Negro `#1d1b18` | 1, 17 |
| Kioto | Rosa `#e2728f` | 2, 13, 14 |
| Nagano | Gris nieve `#c7cdd3` | 3, 4 |
| Tokio | Azul `#2456a6` | 5–8, 11, 12 |
| Fuji | Verde `#3f8a4f` | 9, 10 |
| Osaka | Rojo `#d23a2f` | 15, 16 |

## Al cambiar la app

- Sube la versión en `index.html` (`style.css?v=N`, `app.js?v=N`) y en `sw.js` (`SHELL = 'shell-vN'` y los mismos `?v=N`). Si no, los móviles siguen con la versión anterior.
- Antes de tocar `data/viaje.json` haz `git pull`, porque la app hace commits ("Cambiar transporte", "Reordenar paradas"…).

## Pendiente

- Muchos tramos tienen el transporte marcado "Por confirmar", con una propuesta en `legNotes`: Nagano ↔ Yamanouchi, el Monkey Park, los metros de Tokio, Disneyland, los traslados en Kioto y Osaka, el tren de Rinku Town al aeropuerto a las 6:00…
- Sin plan detallado: el día 6 (Disneyland) y la parte de DisneySea del día 12.
- Reservas: teamLab Planets (día 11, montado con entrada a las 15:00), cena de Nochevieja (día 7), Pokémon Café (opcional) y cena en Pontochō (día 13, opcional).
- Día 9: confirmar con Kakurinbo el acceso en coche en Año Nuevo.
- Día 4: elegir entre la opción A (Zenkō-ji) y la opción B (Shiga Kōgen).
- Día 1: confirmar hasta qué hora hace check-in el PIECE HOSTEL (llegamos hacia las 23:45).
- Día 15: confirmar que el primer hotel de Osaka es el Via Inn Umeda (el enlace del usuario no traía nombre) y el precio de la torre del castillo.
- Día 17: confirmar si el hotel del aeropuerto tiene lanzadera o tren a las 6:00.
- Posición aproximada en el mapa (el botón Maps lleva al sitio exacto): Lakepia Angel, Omiya Yokocho, GiGO Akihabara Building 3, JANPARA Akihabara 5, SHIBUYA109, puente Tatsumi, estación Nankai Namba, Gyoza no Kacchan y el bar retro de Namba.
